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

  async sessions(workspaceId: string): Promise<Session[]> {
    const list = await this.request<Session[]>(this.oc(workspaceId, "/session?roots=true&limit=200"));
    return (list ?? [])
      .filter((s) => !s.parentID && !s.time?.archived)
      .sort((a, b) => (b.time?.updated ?? 0) - (a.time?.updated ?? 0));
  }
  sessionStatus(workspaceId: string) {
    return this.request<Record<string, SessionStatus>>(this.oc(workspaceId, "/session/status"));
  }
  createSession(workspaceId: string, title?: string) {
    return this.request<Session>(this.oc(workspaceId, "/session"), { method: "POST", body: title ? { title } : {} });
  }
  getSession(workspaceId: string, sessionId: string) {
    return this.request<Session>(this.oc(workspaceId, `/session/${encodeURIComponent(sessionId)}`));
  }
  messages(workspaceId: string, sessionId: string) {
    return this.request<MessageWithParts[]>(
      this.oc(workspaceId, `/session/${encodeURIComponent(sessionId)}/message?limit=200`),
      { timeoutMs: 20_000 },
    );
  }
  prompt(workspaceId: string, sessionId: string, text: string, model?: ModelRef | null) {
    return this.request<void>(this.oc(workspaceId, `/session/${encodeURIComponent(sessionId)}/prompt_async`), {
      method: "POST",
      body: { parts: [{ type: "text", text }], ...(model ? { model } : {}) },
      timeoutMs: 30_000,
    });
  }
  abort(workspaceId: string, sessionId: string) {
    return this.request<boolean>(this.oc(workspaceId, `/session/${encodeURIComponent(sessionId)}/abort`), { method: "POST" });
  }
  providers(workspaceId: string) {
    return this.request<ProviderList>(this.oc(workspaceId, "/config/providers"));
  }
  permissions(workspaceId: string) {
    return this.request<PermissionRequest[]>(this.oc(workspaceId, "/permission"));
  }
  replyPermission(workspaceId: string, requestId: string, reply: "once" | "always" | "reject") {
    return this.request<boolean>(this.oc(workspaceId, `/permission/${encodeURIComponent(requestId)}/reply`), {
      method: "POST",
      body: { reply },
    });
  }
  questions(workspaceId: string) {
    return this.request<QuestionRequest[]>(this.oc(workspaceId, "/question"));
  }
  replyQuestion(workspaceId: string, requestId: string, answers: string[][]) {
    return this.request<boolean>(this.oc(workspaceId, `/question/${encodeURIComponent(requestId)}/reply`), {
      method: "POST",
      body: { answers },
    });
  }
  rejectQuestion(workspaceId: string, requestId: string) {
    return this.request<boolean>(this.oc(workspaceId, `/question/${encodeURIComponent(requestId)}/reject`), {
      method: "POST",
    });
  }
}
