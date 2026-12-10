import type {
  MessageWithParts,
  ModelRef,
  PermissionRequest,
  ProviderList,
  QuestionRequest,
  Session,
  SessionStatus,
  WorkspaceList,
} from "./types";
import {
  formAnswer,
  toMessage,
  toPermission,
  toProviderList,
  toQuestion,
  toSession,
  type V2Model,
  type V2Question,
  type V2Session,
} from "./v2";

/** "v1" = classic OpenCode routes under /opencode; "v2" = OpenWork engine v2 under /opencode2/api. */
export type Engine = "v1" | "v2";

export class OpenWorkError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export type Connection = {
  /** e.g. http://192.168.1.20:8787 or https://my-pc.tailnet.ts.net */
  baseUrl: string;
  /** Owner or collaborator token from OpenWork desktop > Settings > OpenWork server */
  token: string;
  label?: string;
};

export function normalizeBaseUrl(raw: string): string {
  let url = raw.trim();
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  return url.replace(/\/+$/, "");
}

const DEFAULT_TIMEOUT = 15_000;

export class OpenWorkClient {
  constructor(public readonly conn: Connection) {}

  headers(extra?: Record<string, string>): Record<string, string> {
    return {
      Authorization: `Bearer ${this.conn.token}`,
      "Content-Type": "application/json",
      "X-OpenWork-Client-Id": "openwork-mobile",
      ...extra,
    };
  }

  async request<T>(path: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? DEFAULT_TIMEOUT);
    let response: Response;
    try {
      response = await fetch(`${this.conn.baseUrl}${path}`, {
        method: init.method ?? "GET",
        headers: this.headers(),
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) throw new OpenWorkError(0, "timeout", "The desktop didn't answer in time.");
      throw new OpenWorkError(0, "network", "Can't reach the desktop. Check the address and that you're on the same network.");
    } finally {
      clearTimeout(timer);
    }
    const text = await response.text();
    let json: any = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    if (!response.ok) {
      const code = typeof json?.code === "string" ? json.code : `http_${response.status}`;
      const message =
        typeof json?.message === "string"
          ? json.message
          : response.status === 401
            ? "The token was rejected. Copy the owner token again from the desktop."
            : `Request failed (${response.status})`;
      throw new OpenWorkError(response.status, code, message);
    }
    return json as T;
  }

  // ---- OpenWork server ----
  health() {
    return this.request<{ ok?: boolean; version?: string }>("/health", { timeoutMs: 6_000 });
  }
  whoami() {
    return this.request<{ ok: boolean; actor: { scope?: string } | null }>("/whoami", { timeoutMs: 6_000 });
  }
  workspaces() {
    return this.request<WorkspaceList>("/workspaces");
  }

  // ---- OpenCode engine, proxied per workspace ----
  oc(workspaceId: string, path: string) {
    return `/workspace/${encodeURIComponent(workspaceId)}/opencode${path}`;
  }
  oc2(workspaceId: string, path: string) {
    return `/workspace/${encodeURIComponent(workspaceId)}/opencode2/api${path}`;
  }

  private engines = new Map<string, Promise<Engine>>();

  /**
   * Which engine holds this workspace's chats. OpenWork desktop with the v2 engine on keeps
   * chats only in v2 (the v1 routes answer, but with an empty list), so prefer v2 when it answers.
   */
  engine(workspaceId: string): Promise<Engine> {
    let found = this.engines.get(workspaceId);
    if (!found) {
      found = this.request<{ data?: unknown }>(this.oc2(workspaceId, "/session/active"), { timeoutMs: 8_000 })
        .then((r) => (r && typeof r === "object" && "data" in r ? ("v2" as const) : ("v1" as const)))
        .catch((e) => {
          if (e instanceof OpenWorkError && (e.status === 0 || e.status === 401)) {
            this.engines.delete(workspaceId);
            throw e;
          }
          return "v1" as const;
        });
      this.engines.set(workspaceId, found);
    }
    return found;
  }

  async sessions(workspaceId: string): Promise<Session[]> {
    let list: Session[];
    if ((await this.engine(workspaceId)) === "v2") {
      const r = await this.request<{ data: V2Session[] }>(this.oc2(workspaceId, "/session?limit=200&order=desc&parentID=null&archived=false"));
      list = (r?.data ?? []).map(toSession);
    } else {
      list = (await this.request<Session[]>(this.oc(workspaceId, "/session?roots=true&limit=200"))) ?? [];
    }
    return list
      .filter((s) => !s.parentID && !s.time?.archived)
      .sort((a, b) => (b.time?.updated ?? 0) - (a.time?.updated ?? 0));
  }
  async sessionStatus(workspaceId: string): Promise<Record<string, SessionStatus>> {
    if ((await this.engine(workspaceId)) === "v2") {
      const r = await this.request<{ data: Record<string, { type: string }> }>(this.oc2(workspaceId, "/session/active"));
      const out: Record<string, SessionStatus> = {};
      for (const id of Object.keys(r?.data ?? {})) out[id] = { type: "busy" };
      return out;
    }
    return this.request<Record<string, SessionStatus>>(this.oc(workspaceId, "/session/status"));
  }
  async createSession(workspaceId: string, title?: string, chosen?: ModelRef | null): Promise<Session> {
    if ((await this.engine(workspaceId)) === "v2") {
      // v2 names chats itself. Use the model picked on the phone; otherwise start on the model
      // the desktop used last, not the engine default (which can be a slow local model).
      let model: V2Model | undefined = chosen ? { id: chosen.modelID, providerID: chosen.providerID } as V2Model : undefined;
      if (!model) try {
        const recent = await this.request<{ data: V2Session[] }>(this.oc2(workspaceId, "/session?limit=1&order=desc"));
        model = recent?.data?.[0]?.model;
      } catch {
        model = undefined;
      }
      const r = await this.request<{ data: V2Session }>(this.oc2(workspaceId, "/session"), {
        method: "POST",
        body: model ? { model: { id: model.id, providerID: model.providerID } } : {},
      });
      return toSession(r.data);
    }
    return this.request<Session>(this.oc(workspaceId, "/session"), { method: "POST", body: title ? { title } : {} });
  }
  async getSession(workspaceId: string, sessionId: string): Promise<Session> {
    if ((await this.engine(workspaceId)) === "v2") {
      const r = await this.request<{ data: V2Session }>(this.oc2(workspaceId, `/session/${encodeURIComponent(sessionId)}`));
      return toSession(r.data);
    }
    return this.request<Session>(this.oc(workspaceId, `/session/${encodeURIComponent(sessionId)}`));
  }
  async messages(workspaceId: string, sessionId: string): Promise<MessageWithParts[]> {
    if ((await this.engine(workspaceId)) === "v2") {
      const r = await this.request<{ data: any[] }>(
        this.oc2(workspaceId, `/session/${encodeURIComponent(sessionId)}/message?limit=200&order=desc`),
        { timeoutMs: 20_000 },
      );
      return (r?.data ?? [])
        .map((m) => toMessage(sessionId, m))
        .filter((m): m is MessageWithParts => !!m);
    }
    return this.request<MessageWithParts[]>(
      this.oc(workspaceId, `/session/${encodeURIComponent(sessionId)}/message?limit=200`),
      { timeoutMs: 20_000 },
    );
  }
  async prompt(workspaceId: string, sessionId: string, text: string, model?: ModelRef | null): Promise<void> {
    if ((await this.engine(workspaceId)) === "v2") {
      const sid = encodeURIComponent(sessionId);
      if (model) {
        await this.request<void>(this.oc2(workspaceId, `/session/${sid}/model`), {
          method: "POST",
          body: { model: { id: model.modelID, providerID: model.providerID } },
        });
      }
      await this.request<unknown>(this.oc2(workspaceId, `/session/${sid}/prompt`), {
        method: "POST",
        body: { text },
        timeoutMs: 30_000,
      });
      return;
    }
    await this.request<void>(this.oc(workspaceId, `/session/${encodeURIComponent(sessionId)}/prompt_async`), {
      method: "POST",
      body: { parts: [{ type: "text", text }], ...(model ? { model } : {}) },
      timeoutMs: 30_000,
    });
  }
  async abort(workspaceId: string, sessionId: string): Promise<boolean> {
    if ((await this.engine(workspaceId)) === "v2") {
      const r = await this.request<{ interrupted?: boolean }>(
        this.oc2(workspaceId, `/session/${encodeURIComponent(sessionId)}/interrupt`),
        { method: "POST" },
      );
      return !!r?.interrupted;
    }
    return this.request<boolean>(this.oc(workspaceId, `/session/${encodeURIComponent(sessionId)}/abort`), { method: "POST" });
  }
  async providers(workspaceId: string): Promise<ProviderList> {
    if ((await this.engine(workspaceId)) === "v2") {
      const [models, providers, def] = await Promise.all([
        this.request<{ data: any[] }>(this.oc2(workspaceId, "/model")),
        this.request<{ data: any[] }>(this.oc2(workspaceId, "/provider")).catch(() => ({ data: [] })),
        this.request<{ data: any }>(this.oc2(workspaceId, "/model/default")).catch(() => ({ data: null })),
      ]);
      return toProviderList(models?.data ?? [], providers?.data ?? [], def?.data ?? null);
    }
    return this.request<ProviderList>(this.oc(workspaceId, "/config/providers"));
  }
  async permissions(workspaceId: string): Promise<PermissionRequest[]> {
    if ((await this.engine(workspaceId)) === "v2") {
      const r = await this.request<{ data: any[] }>(this.oc2(workspaceId, "/permission/request"));
      return (r?.data ?? []).map(toPermission);
    }
    return this.request<PermissionRequest[]>(this.oc(workspaceId, "/permission"));
  }
  async replyPermission(workspaceId: string, request: PermissionRequest, reply: "once" | "always" | "reject"): Promise<boolean> {
    if ((await this.engine(workspaceId)) === "v2") {
      await this.request<unknown>(
        this.oc2(workspaceId, `/session/${encodeURIComponent(request.sessionID)}/permission/${encodeURIComponent(request.id)}/reply`),
        { method: "POST", body: { decision: reply } },
      );
      return true;
    }
    return this.request<boolean>(this.oc(workspaceId, `/permission/${encodeURIComponent(request.id)}/reply`), {
      method: "POST",
      body: { reply },
    });
  }
  async questions(workspaceId: string): Promise<QuestionRequest[]> {
    if ((await this.engine(workspaceId)) === "v2") {
      const r = await this.request<{ data: any[] }>(this.oc2(workspaceId, "/form"));
      return (r?.data ?? []).map(toQuestion);
    }
    return this.request<QuestionRequest[]>(this.oc(workspaceId, "/question"));
  }
  async replyQuestion(workspaceId: string, request: QuestionRequest, answers: string[][]): Promise<boolean> {
    if ((await this.engine(workspaceId)) === "v2") {
      await this.request<unknown>(
        this.oc2(workspaceId, `/session/${encodeURIComponent(request.sessionID)}/form/${encodeURIComponent(request.id)}/reply`),
        { method: "POST", body: { answer: formAnswer(request as V2Question, answers) } },
      );
      return true;
    }
    return this.request<boolean>(this.oc(workspaceId, `/question/${encodeURIComponent(request.id)}/reply`), {
      method: "POST",
      body: { answers },
    });
  }
  async rejectQuestion(workspaceId: string, request: QuestionRequest): Promise<boolean> {
    if ((await this.engine(workspaceId)) === "v2") {
      await this.request<unknown>(
        this.oc2(workspaceId, `/session/${encodeURIComponent(request.sessionID)}/form/${encodeURIComponent(request.id)}`),
        { method: "DELETE" },
      );
      return true;
    }
    return this.request<boolean>(this.oc(workspaceId, `/question/${encodeURIComponent(request.id)}/reject`), {
      method: "POST",
    });
  }
  /** Path of the workspace's event stream (Server-Sent Events) for the engine in use. */
  async eventPath(workspaceId: string): Promise<string> {
    return (await this.engine(workspaceId)) === "v2" ? this.oc2(workspaceId, "/event") : this.oc(workspaceId, "/event");
  }
}
