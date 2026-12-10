import { useCallback, useEffect, useRef, useState } from "react";
import type { Engine, OpenWorkClient } from "../api/client";
import { EventStreamState, subscribeEvents } from "../api/events";
import type {
  MessageInfo,
  MessageWithParts,
  Part,
  PermissionRequest,
  QuestionRequest,
  Session,
  SessionStatus,
} from "../api/types";

type Store = {
  order: string[];
  infos: Record<string, MessageInfo>;
  parts: Record<string, Part[]>;
};

const empty: Store = { order: [], infos: {}, parts: {} };

function fromList(list: MessageWithParts[]): Store {
  const sorted = [...list].sort((a, b) => (a.info.time?.created ?? 0) - (b.info.time?.created ?? 0));
  const store: Store = { order: [], infos: {}, parts: {} };
  for (const m of sorted) {
    store.order.push(m.info.id);
    store.infos[m.info.id] = m.info;
    store.parts[m.info.id] = m.parts ?? [];
  }
  return store;
}

function upsertInfo(store: Store, info: MessageInfo): Store {
  const exists = !!store.infos[info.id];
  let order = store.order;
  if (!exists) {
    order = [...store.order, info.id].sort(
      (a, b) =>
        ((a === info.id ? info : store.infos[a])?.time?.created ?? 0) -
        ((b === info.id ? info : store.infos[b])?.time?.created ?? 0),
    );
  }
  return { order, infos: { ...store.infos, [info.id]: info }, parts: exists ? store.parts : { ...store.parts, [info.id]: store.parts[info.id] ?? [] } };
}

function upsertPart(store: Store, part: Part): Store {
  const list = store.parts[part.messageID] ?? [];
  const idx = list.findIndex((p) => p.id === part.id);
  const next = idx === -1 ? [...list, part] : list.map((p, i) => (i === idx ? part : p));
  return { ...store, parts: { ...store.parts, [part.messageID]: next } };
}

function applyDelta(store: Store, messageID: string, partID: string, field: string, delta: string): Store {
  const list = store.parts[messageID];
  if (!list) return store;
  const idx = list.findIndex((p) => p.id === partID);
  if (idx === -1) return store;
  const part = list[idx] as any;
  const updated = { ...part, [field]: `${part[field] ?? ""}${delta}` };
  return { ...store, parts: { ...store.parts, [messageID]: list.map((p, i) => (i === idx ? updated : p)) } };
}

/** Like applyDelta, but creates the part (and a placeholder message) when it isn't there yet. */
function appendLive(store: Store, sessionID: string, messageID: string, partID: string, type: "text" | "reasoning", delta: string, replace = false): Store {
  let next = store.infos[messageID] ? store : upsertInfo(store, placeholderInfo({ messageID, sessionID } as Part));
  const list = next.parts[messageID] ?? [];
  const existing = list.find((x) => x.id === partID) as any;
  const text = replace ? delta : `${existing?.text ?? ""}${delta}`;
  return upsertPart(next, { id: partID, messageID, sessionID, type, text } as Part);
}

/** Keeps a message that is still streaming when a refetch doesn't include it yet. */
function keepLive(fresh: Store, prev: Store, liveId: string | null): Store {
  if (!liveId || !prev.infos[liveId]) return fresh;
  if (!fresh.infos[liveId]) {
    return {
      order: [...fresh.order, liveId],
      infos: { ...fresh.infos, [liveId]: prev.infos[liveId] },
      parts: { ...fresh.parts, [liveId]: prev.parts[liveId] ?? [] },
    };
  }
  // The server already has part of it: take its tool calls, keep the text we are streaming.
  const streamed = (prev.parts[liveId] ?? []).filter((x) => x.id.includes(":live"));
  if (!streamed.length) return fresh;
  const tools = (fresh.parts[liveId] ?? []).filter((x) => x.type !== "text" && x.type !== "reasoning");
  return { ...fresh, parts: { ...fresh.parts, [liveId]: [...tools, ...streamed] } };
}

export function useSession(client: OpenWorkClient, workspaceId: string, sessionId: string) {
  const [store, setStore] = useState<Store>(empty);
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<SessionStatus>({ type: "idle" });
  const [permissions, setPermissions] = useState<PermissionRequest[]>([]);
  const [questions, setQuestions] = useState<QuestionRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stream, setStream] = useState<EventStreamState>("connecting");
  const lastStream = useRef<EventStreamState>("connecting");
  const engine = useRef<Engine>("v1");
  const liveMessage = useRef<string | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Quietly re-reads messages and pending requests (engine v2 streams text, but tool calls,
  // finished steps and requests are simplest to pick up from the server's own record).
  const refresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(async () => {
      refreshTimer.current = null;
      try {
        const [s, msgs, perms, qs] = await Promise.all([
          client.getSession(workspaceId, sessionId).catch(() => null),
          client.messages(workspaceId, sessionId),
          client.permissions(workspaceId).catch(() => null),
          client.questions(workspaceId).catch(() => null),
        ]);
        if (s) setSession(s);
        setStore((prev) => keepLive(fromList(msgs ?? []), prev, liveMessage.current));
        if (perms) setPermissions(perms.filter((p) => p.sessionID === sessionId));
        if (qs) setQuestions(qs.filter((q) => q.sessionID === sessionId));
      } catch {
        // the next event or a pull-to-refresh will try again
      }
    }, 250);
  }, [client, workspaceId, sessionId]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [s, msgs, st, perms, qs] = await Promise.all([
        client.getSession(workspaceId, sessionId),
        client.messages(workspaceId, sessionId),
        client.sessionStatus(workspaceId).catch(() => ({}) as Record<string, SessionStatus>),
        client.permissions(workspaceId).catch(() => []),
        client.questions(workspaceId).catch(() => []),
      ]);
      setSession(s);
      setStore(fromList(msgs ?? []));
      setStatus(st[sessionId] ?? { type: "idle" });
      setPermissions(perms.filter((p) => p.sessionID === sessionId));
      setQuestions(qs.filter((q) => q.sessionID === sessionId));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [client, workspaceId, sessionId]);

  useEffect(() => {
    load();
    client.engine(workspaceId).then((e) => (engine.current = e)).catch(() => {});
    const sub = subscribeEvents(
      client,
      workspaceId,
      (event) => {
        const p = event.properties ?? {};
        const sid = p.sessionID ?? p.info?.sessionID ?? p.part?.sessionID;
        if (sid !== sessionId && event.type !== "session.updated") return;
        if (engine.current === "v2") {
          handleV2(event.type, p);
          return;
        }
        switch (event.type) {
          case "message.updated":
            setStore((s) => upsertInfo(s, p.info));
            break;
          case "message.removed":
            setStore((s) => ({
              ...s,
              order: s.order.filter((id) => id !== p.messageID),
            }));
            break;
          case "message.part.updated":
            setStore((s) => upsertPart(s.infos[p.part.messageID] ? s : upsertInfo(s, placeholderInfo(p.part)), p.part));
            break;
          case "message.part.delta":
            setStore((s) => applyDelta(s, p.messageID, p.partID, p.field, p.delta));
            break;
          case "message.part.removed":
            setStore((s) => ({
              ...s,
              parts: { ...s.parts, [p.messageID]: (s.parts[p.messageID] ?? []).filter((x) => x.id !== p.partID) },
            }));
            break;
          case "session.status":
            setStatus(p.status);
            break;
          case "session.idle":
            setStatus({ type: "idle" });
            break;
          case "session.updated":
            if (p.info?.id === sessionId) setSession(p.info);
            break;
          case "permission.asked":
            setPermissions((prev) => [...prev.filter((x) => x.id !== p.id), p as PermissionRequest]);
            break;
          case "permission.replied":
            setPermissions((prev) => prev.filter((x) => x.id !== p.requestID));
            break;
          case "question.asked":
            setQuestions((prev) => [...prev.filter((x) => x.id !== p.id), p as QuestionRequest]);
            break;
          case "question.replied":
          case "question.rejected":
            setQuestions((prev) => prev.filter((x) => x.id !== p.requestID));
            break;
        }
      },
      (state) => {
        // After a reconnect, reload so we don't miss anything that happened while offline.
        if (state === "open" && lastStream.current === "reconnecting") load();
        lastStream.current = state;
        setStream(state);
      },
    );
    function handleV2(type: string, p: any) {
      const mid: string | undefined = p.assistantMessageID;
      switch (type) {
        case "session.execution.started":
          setStatus({ type: "busy" });
          break;
        case "session.retry.scheduled":
          setStatus({ type: "retry", attempt: p.attempt ?? 1, message: p.message ?? p.error?.message ?? "", next: p.next ?? 0 });
          break;
        case "session.execution.succeeded":
        case "session.execution.failed":
        case "session.execution.interrupted":
        case "session.idle":
          setStatus({ type: "idle" });
          liveMessage.current = null;
          refresh();
          break;
        case "session.step.started":
          if (mid) {
            liveMessage.current = mid;
            setStore((s) =>
              s.infos[mid]
                ? s
                : upsertInfo(s, {
                    id: mid,
                    sessionID: sessionId,
                    role: "assistant",
                    time: { created: p.started ?? Date.now() },
                    modelID: p.model?.id,
                    providerID: p.model?.providerID,
                  }),
            );
          }
          break;
        case "session.text.started":
        case "session.reasoning.started":
          break;
        case "session.text.delta":
        case "session.reasoning.delta":
        case "session.text.ended":
        case "session.reasoning.ended": {
          if (!mid) break;
          liveMessage.current = mid;
          const kind = type.startsWith("session.text") ? "text" : "reasoning";
          const partID = `${mid}:${kind}:live${p.ordinal ?? 0}`;
          const ended = type.endsWith(".ended");
          if (ended && typeof p.text !== "string") break;
          setStore((s) => appendLive(s, sessionId, mid, partID, kind, ended ? p.text : (p.delta ?? ""), ended));
          break;
        }
        case "session.step.ended":
        case "session.step.failed":
        case "session.tool.called":
        case "session.tool.success":
        case "session.tool.failed":
        case "session.inbox.delivered":
        case "session.inbox.enqueued":
        case "session.synthetic":
        case "session.message.content.updated":
        case "session.renamed":
        case "session.compaction.ended":
        case "session.revert.committed":
        case "permission.asked":
        case "permission.replied":
        case "form.created":
        case "form.replied":
        case "form.cancelled":
          refresh();
          break;
      }
    }

    return () => {
      sub.close();
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, [client, workspaceId, sessionId, load, refresh]);

  const messages = store.order
    .map((id) => ({ info: store.infos[id], parts: store.parts[id] ?? [] }))
    .filter((m) => !!m.info);

  return {
    session,
    messages,
    status,
    permissions,
    questions,
    loading,
    error,
    stream,
    reload: load,
    dropPermission: (id: string) => setPermissions((prev) => prev.filter((x) => x.id !== id)),
    dropQuestion: (id: string) => setQuestions((prev) => prev.filter((x) => x.id !== id)),
    setStatus,
  };
}

function placeholderInfo(part: Part): MessageInfo {
  return { id: part.messageID, sessionID: part.sessionID, role: "assistant", time: { created: Date.now() } };
}
