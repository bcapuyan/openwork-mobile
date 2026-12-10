# OpenWork Mobile

A phone app (iPhone and Android) that drives [OpenWork](https://github.com/different-ai/openwork) desktop on your computer. It shows the same workspaces and chats as the desktop, streams replies live, and lets you send prompts, switch models, approve or deny tool requests, answer the agent's questions, and stop a running task.

It doesn't run any AI itself: everything happens on your desktop, so your files, keys, skills and MCP servers stay there.

## How it works

OpenWork desktop runs a local server (`openwork-server`) on `127.0.0.1`, on a port between 48000 and 51000, protected by a bearer token. The desktop's own UI talks to OpenCode through it at `/workspace/:id/opencode/*`. This app uses the same API:

| What | Endpoint |
| --- | --- |
| Check the connection | `GET /health`, `GET /whoami` |
| Workspaces | `GET /workspaces` |
| Chats | `GET/POST /workspace/:id/opencode/session` |
| Messages | `GET /workspace/:id/opencode/session/:sid/message` |
| Send a prompt | `POST /workspace/:id/opencode/session/:sid/prompt_async` |
| Stop | `POST /workspace/:id/opencode/session/:sid/abort` |
| Live updates (SSE) | `GET /workspace/:id/opencode/event` |
| Approvals | `GET /workspace/:id/opencode/permission`, `POST …/permission/:rid/reply` |
| Questions | `GET /workspace/:id/opencode/question`, `POST …/question/:rid/reply` or `/reject` |
| Models | `GET /workspace/:id/opencode/config/providers` |

Because the desktop server only listens on localhost, your phone needs a bridge to reach it.

## 1. Set up the bridge on your desktop (Windows)

1. Open OpenWork desktop and let it load.
2. Open PowerShell with **Run as administrator**, go to this repo's `desktop` folder, and run:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\openwork-mobile-bridge.ps1
   ```
3. It prints the address(es) to use, such as `http://192.168.1.20:8787`, and the token (also copied to your clipboard).

The script finds OpenWork's port and owner token in `%APPDATA%\OpenWork`, forwards port 8787 to it with Windows' built-in port proxy, and adds a firewall rule that only allows your local network and Tailscale. Run it again if OpenWork's port changes. Undo it with `-Remove`.

**Away from home:** install [Tailscale](https://tailscale.com) on the PC and the phone. The script then also prints a `100.x.x.x` address that works from anywhere, encrypted end to end. On plain home Wi-Fi the connection is unencrypted HTTP, so only use it on a network you trust.

**macOS / Linux:** forward a port yourself, for example `socat TCP-LISTEN:8787,fork,reuseaddr TCP:127.0.0.1:<openwork port>`. The token is in `openwork-server-tokens.json` in OpenWork's app data folder (`credentials.ownerToken`).

## 2. Install the app (Android)

Every push to the repo builds an installable APK in GitHub Actions (`.github/workflows/android-apk.yml`) and publishes it as a GitHub release. On your phone, open the latest release under **Releases**, download the `OpenWork-*.apk`, and open it. Android asks once to allow installs from your browser or Files app; allow it. New versions install over the old one and keep your connection.

Then paste the address and token from step 1 and tap Connect. Pick your workspace and model on the home screen; the model is remembered for every new task.

iPhone needs an Apple developer account to install outside the App Store; that's planned for later.

For development you can still run `npm install && npx expo start`.

## Project layout

```
App.tsx                     navigation (Connect → Home → Chat)
src/api/client.ts           OpenWork server + OpenCode REST client
src/api/events.ts           SSE event stream with auto-reconnect (expo/fetch streaming)
src/state/connection.tsx    saved address + token (Expo SecureStore)
src/state/prefs.tsx         remembered model and workspace
src/state/useSession.ts     live chat state from REST + events
src/screens/*               Connect, Home (workspace, model, new task, recent tasks), Chat
src/components/*            messages, tool calls, approval/question cards, model picker
desktop/openwork-mobile-bridge.ps1   Windows bridge script
```

## Limits of v1

- Works with OpenWork's default engine (v1). Chats routed to the experimental engine v2 (`/opencode2`) aren't shown yet.
- Text only: no attachments, file browser, or skills/MCP settings yet.
- No push notifications; open the app to see tasks that need you.
- Replies are shown as plain text (no Markdown formatting yet).
