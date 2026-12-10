import { useCallback, useEffect, useRef, useState } from "react";
import type { OpenWorkClient } from "../api/client";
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
    const sub = subscribeEvents(
      client,
      workspaceId,
      (event) => {
        const p = event.properties ?? {};
        const sid = p.sessionID ?? p.info?.sessionID ?? p.part?.sessionID;
        if (sid !== sessionId && event.type !== "session.updated") return;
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
    return () => sub.close();
  }, [client, workspaceId, sessionId, load]);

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
