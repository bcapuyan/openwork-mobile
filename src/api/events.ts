import { fetch as streamingFetch } from "expo/fetch";
import type { OpenWorkClient } from "./client";
import type { ServerEvent } from "./types";
import { normalizeV2Event } from "./v2";

export type EventStreamState = "connecting" | "open" | "reconnecting" | "closed";

/**
 * Subscribes to a workspace's OpenCode event stream (Server-Sent Events) through
 * the OpenWork server. Reconnects with backoff until `close()` is called.
 */
export function subscribeEvents(
  client: OpenWorkClient,
  workspaceId: string,
  onEvent: (event: ServerEvent) => void,
  onState?: (state: EventStreamState) => void,
): { close: () => void } {
  let closed = false;
  let controller: AbortController | null = null;
  let attempt = 0;

  const run = async () => {
    while (!closed) {
      onState?.(attempt === 0 ? "connecting" : "reconnecting");
      controller = new AbortController();
      try {
        const path = await client.eventPath(workspaceId);
        const response = await streamingFetch(`${client.conn.baseUrl}${path}`, {
          headers: { ...client.headers(), Accept: "text/event-stream" },
          signal: controller.signal,
        });
        if (!response.ok || !response.body) throw new Error(`event stream failed (${response.status})`);
        onState?.("open");
        attempt = 0;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!closed) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let index: number;
          while ((index = buffer.search(/\r?\n\r?\n/)) !== -1) {
            const raw = buffer.slice(0, index);
            buffer = buffer.slice(index).replace(/^\r?\n\r?\n/, "");
            const data = raw
              .split(/\r?\n/)
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trimStart())
              .join("\n");
            if (!data) continue;
            try {
              const parsed = JSON.parse(data);
              // Some engines wrap events as { payload: {type, properties} }; engine v2 sends {type, data}.
              const event = normalizeV2Event(parsed?.payload?.type ? parsed.payload : parsed) as ServerEvent | null;
              if (event?.type) onEvent(event);
            } catch {
              // ignore malformed frame
            }
          }
        }
      } catch {
        // fall through to reconnect
      }
      if (closed) break;
      attempt += 1;
      onState?.("reconnecting");
      const delay = Math.min(15_000, 500 * 2 ** Math.min(attempt, 5));
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    onState?.("closed");
  };

  void run();
  return {
    close: () => {
      closed = true;
      controller?.abort();
    },
  };
}
