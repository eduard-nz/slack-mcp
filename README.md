# Slack MCP

MCP server that pipes Cursor agent questions to Slack (DM or private channel). When the agent needs a decision, confirmation, or answer, it sends the prompt to Slack; your reply in Slack is returned to the agent so the conversation continues. Works in both Agent and Background Agent mode.

## Features

- **`ask_user_via_slack`** — Agent sends a question (and optional choices) to Slack and waits for your reply (or a 15‑minute timeout). When you pass **options**, they appear as **clickable buttons** in Slack; you can click one or reply with text in the thread. Your reply is passed back to the agent. Requires **session_id** (and optional **thread_title**); see Thread-per-session below.
- **`notify_slack`** — One-way notification to Slack (e.g. “I’ve finished. You can give me more work.”). Requires **session_id** (and optional **thread_title**).

No configurable safe-commands list; this is a pure relay of agent ↔ user interaction through Slack.

### Thread-per-session

Each agent session uses a **single Slack thread**. Pass a stable **session_id** on every call (same value for the whole session) and, on the first message, an optional **thread_title** — that title is shown in **bold** as the thread parent in Slack. When you run multiple agents (e.g. different Composer tabs), use a different session_id per agent so each gets its own thread. Add a Cursor rule so the agent always passes session_id and a short task description as thread_title on its first Slack message.

## Prerequisites

- Node.js 20+
- A Slack app with Bot User OAuth Token and Socket Mode (app-level token)

## Slack app setup

**Option A — Import the app manifest (recommended)**  
Go to [api.slack.com/apps](https://api.slack.com/apps) → **Create New App** → **From an app manifest** → choose your workspace → paste the contents of [`slack-app-manifest.yml`](slack-app-manifest.yml) (or upload the file). That creates an app with the right bot scopes and event subscriptions. Then:

1. **Socket Mode** → Enable Socket Mode and create an **App-level token** with scope `connections:write`. Copy the token (starts with `xapp-`).
2. **Install App** to your workspace and copy the **Bot User OAuth Token** (starts with `xoxb-`).
3. **Channel or DM**: Use a **private channel** (invite the app, then set `SLACK_CHANNEL_ID` to the channel ID), a **public channel** (add the app to the channel; see below), or a **DM** (set `SLACK_DM_USER_ID` to your Slack user ID; the server will open the DM on first use).

   **Public channels**: The manifest includes `message.channels` and `channels:read` / `channels:history` so replies in public channels are received. If you created the app from an older manifest, add bot event **message.channels** and scopes **channels:read**, **channels:history** under OAuth & Permissions, then **reinstall** the app.

   **Clickable options (buttons)**: When the agent sends options, they are shown as Slack buttons. Ensure **Interactivity & Shortcuts** is enabled in your app (Socket Mode delivers interactions over the WebSocket, so no Request URL is required).

**Option B — Manual setup**  
1. Create an app at [api.slack.com/apps](https://api.slack.com/apps).
2. **OAuth & Permissions** → Bot Token Scopes: `chat:write`, `im:history`, `im:read`, `im:write`. For a private channel add `groups:history`, `groups:read`. For a public channel add `channels:read`, `channels:history`.
3. **Event Subscriptions** → Enable. Under “Socket Mode” (see step 4) you’ll receive events over WebSocket.
4. **Socket Mode** → Enable. Create an **App-level token** with `connections:write`. Copy the token (starts with `xapp-`).
5. **Event Subscriptions** → Subscribe to bot events: `message.im` (DMs), `message.groups` (private channels), and `message.channels` (public channels) if you use a public channel.
6. **Install App** to your workspace and copy the **Bot User OAuth Token** (starts with `xoxb-`).
7. **Channel or DM**:
   - **Private channel**: Invite the app to the channel, then copy the channel ID from the channel’s context menu or URL.
   - **DM**: Use your Slack user ID (e.g. from profile → “Copy member ID”) and set `SLACK_DM_USER_ID`; the server will open the DM on first use.

## Install and run

```bash
cp .env.example .env
# Edit .env and set SLACK_BOT_TOKEN, SLACK_APP_LEVEL_TOKEN, and either SLACK_CHANNEL_ID or SLACK_DM_USER_ID.

npm install
npm run build
npm start
```

For development (no build step):

```bash
npm run dev
```

## Cursor MCP config

Add the server to Cursor so the agent can use the tools.

1. Build the project: `npm run build`.
2. In this repo, `.cursor/mcp.json` is an example. For a real setup, use **Cursor Settings → Features → MCP** (or global `~/.cursor/mcp.json`), and add a server that runs the built script with env vars set:

   - **Command**: `node`
   - **Args**: `dist/index.js` (or full path to `dist/index.js` in this repo).
   - **Env**: `SLACK_BOT_TOKEN`, `SLACK_APP_LEVEL_TOKEN`, and either `SLACK_CHANNEL_ID` or `SLACK_DM_USER_ID`. Optionally `ASK_TIMEOUT_SECONDS` (default 900), `ASK_NO_RESPONSE_DEFAULT` (`neutral` | `abort` | `read_only`).

   If Cursor runs the command with the project as the working directory, `args` can be `["dist/index.js"]`. Otherwise use the absolute path to `dist/index.js`.

3. Restart Cursor so it picks up the MCP server. The tools `ask_user_via_slack` and `notify_slack` will be available in Composer/Agent.

### Using this MCP from other projects (macOS + devcontainers)

**Why it worked here without Node on the host:** When you open this repo in its devcontainer, Cursor runs the workspace’s MCP server (from `.cursor/mcp.json`) **inside the container**. So the container’s Node and this repo’s `dist/` are used—no Node on the host needed for *this* project.

**Making slack-mcp available in other projects:** Cursor runs **global** MCP config (Settings → MCP or `~/.cursor/mcp.json`) on the **host**. So to have slack-mcp in every workspace (e.g. other repos that each have their own devcontainer), you need:

- **Node.js on the host** — Install Node 20+ on macOS so Cursor can run `node .../dist/index.js` on the host.
- **slack-mcp built and on the host** — When you build in this repo’s devcontainer, `dist/` is written into the mounted folder, so it exists at the host path (e.g. `~/Projects/slack-mcp/dist/`). The host only needs that path; you can keep building in the container.

**Recommended: global MCP config (for all projects)**

1. Install Node.js on macOS.
2. Ensure slack-mcp is built (e.g. in this repo’s devcontainer run `npm run build`).
3. On the host, open **Cursor Settings → Features → MCP** (or edit `~/.cursor/mcp.json`) and add the server with **absolute path** to `dist/index.js` on the host and your env vars.
4. Restart Cursor. The tools are then available in every workspace.

**Alternative: only in this repo**

If you only need slack-mcp when working in this repo, the current setup is enough: `.cursor/mcp.json` with `node` + `dist/index.js` runs in the devcontainer when you’re here. No Node on the host required.

## Dev Container

Open the repo in a Dev Container (e.g. “Reopen in Container” in VS Code/Cursor) for a consistent Node 22 + npm environment. After the container is created, run `npm install` if needed, then `npm run build` and `npm start` (or use the MCP config as above; ensure env vars are set in the container or in Cursor’s MCP env).

## Env reference

| Variable | Required | Description |
|----------|----------|-------------|
| `SLACK_BOT_TOKEN` | Yes | Bot User OAuth Token (`xoxb-...`). |
| `SLACK_APP_LEVEL_TOKEN` | Yes | App-level token for Socket Mode (`xapp-...`). |
| `SLACK_CHANNEL_ID` | One of | Private (or public) channel ID to send messages to. |
| `SLACK_DM_USER_ID` | One of | Your Slack user ID to use a DM instead of a channel. |
| `ASK_TIMEOUT_SECONDS` | No | Seconds to wait for a reply (default: 900 = 15 min). |
| `ASK_NO_RESPONSE_DEFAULT` | No | When no reply in time: `neutral`, `abort`, or `read_only` (default: `neutral`). |
| `DEBUG` | No | Set to a string containing `slack-mcp` (e.g. `DEBUG=slack-mcp`) to log to `slack-mcp-debug.log` (or `SLACK_MCP_DEBUG_LOG` path). |
| `SLACK_MCP_DEBUG_LOG` | No | Path for debug log file when DEBUG is set (default: `slack-mcp-debug.log` in working directory). |

## Troubleshooting: replies not reaching the agent

If you reply in Slack but the agent never gets the response:

1. **Enable debug logging**: Add `"DEBUG": "slack-mcp"` to the MCP server’s `env` in `.cursor/mcp.json` (or in Cursor Settings → Features → MCP → your slack-mcp server → Environment). Reload the window.
2. **See the logs**: When debug is on, the server writes to a **file** in your project so you don’t depend on Cursor’s output panel. After reloading, trigger `ask_user_via_slack` once, then open **`slack-mcp-debug.log`** in the project root (or run `tail -f slack-mcp-debug.log` in a terminal). You should see:
   - A line like `Socket Mode started, listening for replies in channel ... Debug log file: ...` when the server starts.
   - `ask sent, waiting for reply` when a question is sent to Slack.
   - When you reply in Slack (in the **same thread**): either `message event` and then `resolved with reply:`, or `skip: ...` (channel mismatch, thread mismatch, no pending ask) explaining why the reply was ignored.
   - To use a different path, set `SLACK_MCP_DEBUG_LOG` in the MCP server env (e.g. `/tmp/slack-mcp.log`).
3. **Channel vs thread**: Reply in the **thread** under the bot’s message (use “Reply in thread”), not as a new top-level message in the channel.
4. **Public channel**: If the channel ID starts with `C`, the app must subscribe to **message.channels** and have **channels:read** / **channels:history**; reinstall the app after adding them.

## Stop notification

To get a Slack message when the agent finishes, instruct the agent (e.g. in a Cursor rule or system prompt) to call `notify_slack("I've finished. You can give me more work.", session_id)` when it completes a task (use the same session_id as for the rest of the session).

## License

MIT
