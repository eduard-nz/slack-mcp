# Slack–Cursor MCP Bridge — Implementation Plan

This document is the implementation plan for the project. It is kept in the repo so it stays available in the devcontainer and for future reference.

## Goal

Remote interaction with the Cursor agent via Slack: when the agent needs a decision, confirmation, or free-form answer, that prompt is sent to a Slack DM or private channel; your reply in Slack is returned to the agent so the conversation continues. No configurable safe-commands list—only piping agent interactions through Slack.

## Architecture

```mermaid
sequenceDiagram
  participant Agent as Cursor Agent
  participant MCP as MCP Server
  participant Slack as Slack API

  Agent->>MCP: call ask_user_via_slack("Which option? A or B")
  MCP->>Slack: chat.postMessage (DM or private channel)
  MCP->>MCP: wait for reply (Promise + timeout)
  Note over Slack: User replies in Slack
  Slack->>MCP: Events API (message event via Socket Mode)
  MCP->>MCP: resolve Promise with reply text
  MCP->>Agent: return reply "A"
  Agent->>Agent: continue with user choice
```

- **One main tool**: `ask_user_via_slack(message, session_id, thread_title?, options?)` — sends the message to Slack, optionally formats options (e.g. as numbered list), and blocks until the user sends a message in that conversation (or timeout). Returns the user’s message text to the agent.
- **Optional second tool**: `notify_slack(message, session_id, thread_title?)` — one-way notification to Slack (no waiting for reply), for status updates or context. **Stop notification**: instruct the agent (e.g. in system prompt or a Cursor rule) to call `notify_slack("I've finished. You can give me more work.")` when it completes a task; then you’ll get a Slack notification and can reply with a new request.
- **Slack**: Outbound via Web API (`chat.postMessage`); inbound via Events API over **Socket Mode** (no public URL). Target is a single DM or private channel (configurable).

## Tech Stack

- **Runtime**: Node.js + TypeScript
- **MCP**: `@modelcontextprotocol/sdk` with stdio transport
- **Slack**: `@slack/web-api`, `@slack/socket-mode` for Socket Mode and message events
- **State**: In-process session store (session_id → thread_ts), and multiple pending asks keyed by thread and request ID, with timeout and correlation

## Project Layout (as implemented)

| Path | Purpose |
|------|--------|
| `src/index.ts` | MCP server (stdio), register tools, start Slack Socket Mode client |
| `src/slack.ts` | Post message, Socket Mode listener, pending-reply Promise + timeout |
| `src/tools.ts` | `ask_user_via_slack` and `notify_slack`; call Slack client and return result |
| `.env.example` | Env var reference |
| `.cursor/mcp.json` | Example Cursor MCP config |
| `.devcontainer/devcontainer.json` | Dev container (Node 22, postCreateCommand: npm install) |
| `slack-app-manifest.yml` | Slack app manifest for “Create app from manifest” import |
| `README.md` | Setup, Slack app (manifest + manual), Cursor config, env reference |

## Key Implementation Details

- **Threading**: One thread per agent session. Each session has a stable `session_id`; the first message for that session creates a new Slack thread with a **bold** title (`thread_title` or "Agent session"). All subsequent messages (ask and notify) for that session go into the same thread. Multiple agents (different sessions) get separate threads in the same channel.
- **Matching replies**: Multiple pending asks are allowed (one per thread). Store pending by thread key and by request ID. On `message` event, look up by channel and thread_ts; resolve the matching pending ask and clear it. On timeout or interactive (button) response, resolve and remove from both maps. Ignore bot messages.
- **Timeout (15 min default)**: `ASK_TIMEOUT_SECONDS` default 900. Return configurable no-response message so the agent is never stuck. Agent can be instructed to retry or use the no-response default.
- **No-response default**: `ASK_NO_RESPONSE_DEFAULT`: `neutral` \| `abort` \| `read_only` so the agent can behave predictably when you don’t reply in time.

## Design Notes (from Reddit thread)

- **15-min timeout**: Control returns to the agent so it never hangs if you’re temporarily AFK; give enough context upfront and optionally instruct the agent to retry.
- **Correlation and expiry**: Each ask has a request ID; when the timeout fires, the pending request is expired so a late reply cannot resume a different run.
- **No-response default**: Per-tool or global default (e.g. abort vs read_only) for predictable behavior when you don’t reply in time.

## Out of Scope

- Configurable list of safe commands or any command execution from Slack.
- Full bidirectional chat mirroring (every agent message streamed to Slack); the design is “agent asks → Slack → user replies → agent continues” via one explicit tool.

## Slack App Manifest (added)

- **Option A**: Import `slack-app-manifest.yml` in Slack’s “Create app from manifest” UI (recommended in README).
- **Option B**: Manual Slack app setup (scopes, Socket Mode, event subscriptions) as described in README.
- After creating the app (either way), enable Socket Mode and create an App-level token (`xapp-`); install the app and use the Bot token (`xoxb-`) and channel/DM ID in env.
