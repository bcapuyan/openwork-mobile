// Minimal subset of the OpenWork server + OpenCode wire types used by the app.
// Source of truth: different-ai/openwork packages/types and @opencode-ai/sdk v2.

export type Workspace = {
  id: string;
  name: string;
  path: string;
  displayName?: string | null;
  preset?: string;
};

export type WorkspaceList = {
  items: Workspace[];
  activeId?: string | null;
};

export type Session = {
  id: string;
  title: string;
  parentID?: string;
  directory?: string;
  model?: { id: string; providerID: string };
  time: { created: number; updated: number; archived?: number };
};

export type SessionStatus =
  | { type: "idle" }
  | { type: "busy" }
  | { type: "retry"; attempt: number; message: string; next: number };

export type MessageInfo = {
  id: string;
  sessionID: string;
  role: "user" | "assistant";
  time: { created: number; completed?: number };
  modelID?: string;
  providerID?: string;
  model?: { providerID: string; modelID: string };
  error?: { name?: string; data?: { message?: string } };
};

export type ToolState =
  | { status: "pending"; input?: Record<string, unknown> }
  | { status: "running"; input: Record<string, unknown>; title?: string }
  | { status: "completed"; input: Record<string, unknown>; output: string; title: string }
  | { status: "error"; input: Record<string, unknown>; error: string };

export type Part =
  | { id: string; messageID: string; sessionID: string; type: "text"; text: string; synthetic?: boolean; ignored?: boolean }
  | { id: string; messageID: string; sessionID: string; type: "reasoning"; text: string }
  | { id: string; messageID: string; sessionID: string; type: "tool"; tool: string; callID: string; state: ToolState }
  | { id: string; messageID: string; sessionID: string; type: "file"; mime: string; filename?: string; url: string }
  | { id: string; messageID: string; sessionID: string; type: string; [key: string]: unknown };

export type MessageWithParts = { info: MessageInfo; parts: Part[] };

export type PermissionRequest = {
  id: string;
  sessionID: string;
  permission: string;
  patterns: string[];
  metadata: Record<string, unknown>;
  always: string[];
};

export type QuestionOption = { label: string; description: string };
export type QuestionInfo = {
  question: string;
  header: string;
  options: QuestionOption[];
  multiple?: boolean;
  custom?: boolean;
};
export type QuestionRequest = { id: string; sessionID: string; questions: QuestionInfo[] };

export type Model = { id: string; providerID: string; name: string };
export type Provider = { id: string; name: string; models: Record<string, Model> };
export type ProviderList = { providers: Provider[]; default: Record<string, string> };

export type ModelRef = { providerID: string; modelID: string };

export type ServerEvent = { type: string; properties: any };
