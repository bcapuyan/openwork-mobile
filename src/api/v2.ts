// Adapters for OpenWork's "engine v2" (opencode2), which OpenWork desktop routes chats to
// when Settings has the v2 engine on. Its HTTP API lives under
// /workspace/<id>/opencode2/api/... and wraps results as { data }. These helpers turn its
// shapes into the v1 shapes the rest of the app already renders.
import type {
  MessageInfo,
  MessageWithParts,
  Part,
  PermissionRequest,
  ProviderList,
  QuestionInfo,
  QuestionRequest,
  Session,
} from "./types";

export type V2Model = { id: string; providerID: string; variant?: string };

export type V2Session = {
  id: string;
  title?: string;
  parentID?: string;
  model?: V2Model;
  location?: { directory?: string };
  time: { created: number; updated: number; archived?: number; busy?: number; idle?: number };
};

export function toSession(s: V2Session): Session {
  return {
    id: s.id,
    title: s.title ?? "",
    parentID: s.parentID,
    directory: s.location?.directory,
    model: s.model ? { id: s.model.id, providerID: s.model.providerID } : undefined,
    time: { created: s.time?.created ?? 0, updated: s.time?.updated ?? s.time?.created ?? 0, archived: s.time?.archived },
  };
}

type V2Content =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | {
      type: "tool";
      id: string;
      name: string;
      state:
        | { status: "streaming"; input: string }
        | { status: "running"; input: Record<string, unknown>; metadata?: Record<string, unknown> }
        | { status: "completed"; input: Record<string, unknown>; content?: { type: string; text?: string; name?: string | null; mime?: string }[] }
        | { status: "error"; input: Record<string, unknown>; error?: { message?: string } };
    }
  | { type: string; [key: string]: unknown };

type V2Message = {
  id: string;
  type: string;
  time: { created: number; completed?: number };
  text?: string;
  files?: { name?: string; mime?: string; uri?: string }[];
  model?: V2Model;
  content?: V2Content[];
  error?: { type?: string; message?: string };
  finish?: string;
};

function contentText(content?: { type: string; text?: string; name?: string | null; mime?: string }[]) {
  return (content ?? [])
    .map((c) => (c.type === "text" ? c.text ?? "" : `[${c.name ?? c.mime ?? "file"}]`))
    .join("\n");
}

/** Converts one v2 message into the v1 {info, parts} shape, or null for bookkeeping entries. */
export function toMessage(sessionID: string, m: V2Message): MessageWithParts | null {
  const base = { messageID: m.id, sessionID };
  if (m.type === "user") {
    const info: MessageInfo = { id: m.id, sessionID, role: "user", time: { created: m.time.created } };
    const parts: Part[] = [];
    if (m.text) parts.push({ ...base, id: `${m.id}:text`, type: "text", text: m.text });
    (m.files ?? []).forEach((f, i) =>
      parts.push({ ...base, id: `${m.id}:file:${i}`, type: "file", mime: f.mime ?? "", filename: f.name, url: f.uri ?? "" }),
    );
    return { info, parts };
  }
  if (m.type === "assistant") {
    const info: MessageInfo = {
      id: m.id,
      sessionID,
      role: "assistant",
      time: { created: m.time.created, completed: m.time.completed },
      modelID: m.model?.id,
      providerID: m.model?.providerID,
      error: m.error
        ? { name: m.error.type === "interrupted" || m.finish === "interrupted" ? "MessageAbortedError" : m.error.type, data: { message: m.error.message } }
        : m.finish === "interrupted"
          ? { name: "MessageAbortedError" }
          : undefined,
    };
    const parts: Part[] = [];
    (m.content ?? []).forEach((c, i) => {
      if (c.type === "text") parts.push({ ...base, id: `${m.id}:text:${i}`, type: "text", text: (c as any).text ?? "" });
      else if (c.type === "reasoning") parts.push({ ...base, id: `${m.id}:reasoning:${i}`, type: "reasoning", text: (c as any).text ?? "" });
      else if (c.type === "tool") {
        const t = c as Extract<V2Content, { type: "tool" }>;
        const st = t.state;
        const input = st.status === "streaming" ? {} : (st.input ?? {});
        const state =
          st.status === "completed"
            ? { status: "completed" as const, input, output: contentText(st.content), title: "" }
            : st.status === "error"
              ? { status: "error" as const, input, error: st.error?.message ?? "Tool failed" }
              : st.status === "running"
                ? { status: "running" as const, input }
                : { status: "pending" as const, input };
        parts.push({ ...base, id: `${m.id}:tool:${t.id}`, type: "tool", tool: t.name, callID: t.id, state });
      }
    });
    return { info, parts };
  }
  return null;
}

export function toPermission(p: {
  id: string;
  sessionID: string;
  action: string;
  resources?: string[];
  save?: string[];
  metadata?: Record<string, unknown>;
  message?: string;
}): PermissionRequest {
  return {
    id: p.id,
    sessionID: p.sessionID,
    permission: p.message || p.action,
    patterns: p.resources ?? [],
    metadata: p.metadata ?? {},
    always: p.save ?? [],
  };
}

type V2FormField = {
  key: string;
  type: string;
  title?: string;
  description?: string;
  hidden?: boolean;
  options?: { value: string; label: string }[];
  custom?: boolean;
  url?: string;
};

/** A v2 form, kept with its field keys so answers can be sent back keyed by field. */
export type V2Question = QuestionRequest & { fieldKeys: string[]; fieldTypes: string[] };

export function toQuestion(f: { id: string; sessionID: string; title?: string; fields?: V2FormField[] }): V2Question {
  const fields = (f.fields ?? []).filter((x) => !x.hidden);
  const questions: QuestionInfo[] = fields.map((x) => {
    const options =
      x.type === "boolean"
        ? [
            { label: "Yes", description: "" },
            { label: "No", description: "" },
          ]
        : (x.options ?? []).map((o) => ({ label: o.label, description: o.value !== o.label ? o.value : "" }));
    return {
      question: [x.title ?? f.title ?? x.key, x.description, x.url].filter(Boolean).join("\n"),
      header: f.title ?? "",
      options,
      multiple: x.type === "multiselect",
      custom: x.type === "boolean" ? false : options.length === 0 ? true : x.custom !== false,
    };
  });
  return { id: f.id, sessionID: f.sessionID, questions, fieldKeys: fields.map((x) => x.key), fieldTypes: fields.map((x) => x.type) };
}

/** Builds a v2 form answer from the card's picked labels. */
export function formAnswer(q: V2Question, answers: string[][]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  q.fieldKeys.forEach((key, i) => {
    const type = q.fieldTypes[i];
    const picked = (answers[i] ?? []).map((label) => {
      const opt = q.questions[i]?.options.find((o) => o.label === label);
      return opt ? opt.description || opt.label : label;
    });
    if (type === "external") return;
    if (type === "multiselect") out[key] = picked;
    else if (type === "boolean") out[key] = picked[0] === "Yes";
    else if (type === "number" || type === "integer") {
      const n = Number(picked[0]);
      if (!Number.isNaN(n)) out[key] = n;
    } else if (picked[0] !== undefined) out[key] = picked[0];
  });
  return out;
}

export function toProviderList(
  models: { id: string; providerID: string; name?: string; enabled?: boolean; status?: string }[],
  providers: { id: string; name?: string }[],
  def: { id: string; providerID: string } | null,
): ProviderList {
  const byId: ProviderList["providers"] = [];
  const index: Record<string, ProviderList["providers"][number]> = {};
  for (const m of models) {
    if (m.enabled === false) continue;
    let p = index[m.providerID];
    if (!p) {
      p = { id: m.providerID, name: providers.find((x) => x.id === m.providerID)?.name ?? m.providerID, models: {} };
      index[m.providerID] = p;
      byId.push(p);
    }
    p.models[m.id] = { id: m.id, providerID: m.providerID, name: m.name ?? m.id };
  }
  return { providers: byId, default: def ? { [def.providerID]: def.id } : {} };
}

/** Maps a raw v2 event frame ({type, data, ...}) to the app's {type, properties} shape. */
export function normalizeV2Event(raw: any): { type: string; properties: any } | null {
  if (!raw || typeof raw.type !== "string") return null;
  if (raw.properties) return raw;
  return { type: raw.type, properties: raw.data ?? {} };
}
