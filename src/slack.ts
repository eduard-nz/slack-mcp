import { appendFileSync } from "fs";
import { join } from "path";
import { WebClient } from "@slack/web-api";
import { SocketModeClient } from "@slack/socket-mode";
import { nanoid } from "nanoid";

const ASK_TIMEOUT_SECONDS = parseInt(process.env.ASK_TIMEOUT_SECONDS ?? "900", 10);
const ASK_NO_RESPONSE_DEFAULT = (process.env.ASK_NO_RESPONSE_DEFAULT ?? "neutral") as "neutral" | "abort" | "read_only";
const DEBUG = process.env.DEBUG?.includes("slack-mcp") ?? false;
const DEBUG_LOG_PATH = process.env.SLACK_MCP_DEBUG_LOG ?? join(process.cwd(), "slack-mcp-debug.log");

function log(...args: unknown[]): void {
  if (!DEBUG) return;
  const line = `[${new Date().toISOString()}] [slack-mcp] ${args.map((a) => (typeof a === "object" ? JSON.stringify(a) : String(a))).join(" ")}\n`;
  try {
    appendFileSync(DEBUG_LOG_PATH, line);
  } catch {
    console.error("[slack-mcp]", ...args);
  }
}

const NO_RESPONSE_MESSAGES: Record<string, string> = {
  neutral: "[No reply from user in time.]",
  abort: "[No reply from user in time. Assume abort / do not proceed.]",
  read_only: "[No reply from user in time. Proceed in read-only / safe way if possible.]",
};

interface PendingAsk {
  requestId: string;
  channelId: string;
  threadTs: string;
  resolve: (value: string) => void;
  timeoutHandle: ReturnType<typeof setTimeout>;
}

let web: WebClient;
let socketClient: SocketModeClient | null = null;
let resolvedChannelId: string | null = null;

const sessionStore = new Map<string, { channelId: string; threadTs: string }>();
const pendingByThreadKey = new Map<string, PendingAsk>();
const pendingByRequestId = new Map<string, PendingAsk>();

function threadKey(channelId: string, threadTs: string): string {
  return `${channelId}:${threadTs}`;
}

function removePending(p: PendingAsk): void {
  pendingByThreadKey.delete(threadKey(p.channelId, p.threadTs));
  pendingByRequestId.delete(p.requestId);
  clearTimeout(p.timeoutHandle);
}

export async function getOrCreateThreadForSession(
  sessionId: string,
  threadTitle?: string
): Promise<{ channelId: string; threadTs: string }> {
  const existing = sessionStore.get(sessionId);
  if (existing) return existing;

  const channelId = await getChannelId();
  const title = threadTitle?.trim() || "Agent session";
  const boldTitle = `*${title}*`;
  const result = await web.chat.postMessage({
    channel: channelId,
    text: boldTitle,
  });
  const threadTs = (result.ts ?? result.message?.ts) as string;
  if (!threadTs) throw new Error("Slack did not return message ts for thread title");
  sessionStore.set(sessionId, { channelId, threadTs });
  log("created thread for session", sessionId, { channelId, threadTs });
  return { channelId, threadTs };
}

function getNoResponseMessage(): string {
  return NO_RESPONSE_MESSAGES[ASK_NO_RESPONSE_DEFAULT] ?? NO_RESPONSE_MESSAGES.neutral;
}

export function initSlack(): void {
  const token = process.env.SLACK_BOT_TOKEN;
  const appToken = process.env.SLACK_APP_LEVEL_TOKEN;
  if (!token) throw new Error("SLACK_BOT_TOKEN is required");
  if (!appToken) throw new Error("SLACK_APP_LEVEL_TOKEN is required (Socket Mode)");
  web = new WebClient(token);
}

export async function getChannelId(): Promise<string> {
  if (resolvedChannelId) return resolvedChannelId;

  const channelId = process.env.SLACK_CHANNEL_ID;
  const dmUserId = process.env.SLACK_DM_USER_ID;

  if (channelId) {
    resolvedChannelId = channelId;
    return channelId;
  }

  if (dmUserId) {
    const open = await web.conversations.open({ users: dmUserId });
    if (!open.channel?.id) throw new Error("Failed to open DM with SLACK_DM_USER_ID");
    resolvedChannelId = open.channel.id;
    return resolvedChannelId;
  }

  throw new Error("Set either SLACK_CHANNEL_ID or SLACK_DM_USER_ID");
}

export async function startSocketMode(): Promise<void> {
  const appToken = process.env.SLACK_APP_LEVEL_TOKEN;
  if (!appToken) throw new Error("SLACK_APP_LEVEL_TOKEN is required");

  socketClient = new SocketModeClient({ appToken });
  const channelId = await getChannelId();

  log("Socket Mode started, listening for replies in channel", channelId, "Debug log file:", DEBUG_LOG_PATH);

  socketClient.on("message", (payload) => {
    // Socket Mode emits { event: innerSlackEvent, body, ... }; the inner event has channel, text, thread_ts, etc.
    const e = (payload as { event?: { channel?: string; thread_ts?: string; ts?: string; bot_id?: string; text?: string } }).event ?? payload;
    log("message event", { channel: e.channel, thread_ts: e.thread_ts, ts: e.ts, bot_id: e.bot_id, text: e.text?.slice(0, 50) });
    if (e.bot_id) {
      log("skip: bot message");
      return;
    }
    if (e.channel !== channelId) {
      log("skip: channel mismatch", { eventChannel: e.channel, expected: channelId });
      return;
    }

    const eventThreadTs = e.thread_ts ?? e.ts;
    const key = threadKey(e.channel!, eventThreadTs);
    const pending = pendingByThreadKey.get(key);
    if (!pending) {
      log("skip: no pending ask for thread", key);
      return;
    }

    // When Slack omits thread_ts on a reply (e.g. some clients), accept the first user message in this channel as the reply
    const noThreadTs = e.thread_ts === undefined || e.thread_ts === null;
    if (eventThreadTs !== pending.threadTs && noThreadTs) {
      log("accepting reply without thread_ts (Slack may omit it for thread replies)", { eventTs: e.ts });
    }

    const text = typeof e.text === "string" ? e.text : "";
    log("resolved with reply:", text.slice(0, 80));
    removePending(pending);
    pending.resolve(text);
  });

  socketClient.on("interactive", (payload: { body?: string | Record<string, unknown>; ack?: () => Promise<void> }) => {
    const raw = payload.body;
    const body = typeof raw === "string" ? (JSON.parse(raw) as Record<string, unknown>) : raw;
    if (!body || body.type !== "block_actions") return;

    const actions = body.actions as Array<{
      action_id?: string;
      selected_option?: { value?: string; text?: { text?: string } };
    }> | undefined;
    const first = actions?.[0];
    if (!first?.action_id?.startsWith(ASK_ACTION_PREFIX)) return;

    const selected = first.selected_option;
    if (selected == null) {
      log("interactive: radio deselected, ignoring");
      payload.ack?.().catch((err) => log("interactive ack error", err));
      return;
    }

    const requestId = first.action_id.slice(ASK_ACTION_PREFIX.length);
    const pending = pendingByRequestId.get(requestId);
    if (!pending) {
      log("interactive: no matching pending ask for action_id", first.action_id);
      payload.ack?.().catch((err) => log("interactive ack error", err));
      return;
    }

    const value = String(selected.value ?? selected.text?.text ?? "").trim();
    if (value === "") {
      payload.ack?.().catch((err) => log("interactive ack error", err));
      return;
    }

    log("interactive resolved", { requestId, value });
    removePending(pending);
    pending.resolve(value);

    payload.ack?.().catch((err) => log("interactive ack error", err));
  });

  await socketClient.start();
}

const ASK_ACTION_PREFIX = "ask:";

export async function postMessage(
  text: string,
  options: { sessionId: string; threadTitle?: string; requestId?: string; buttonOptions?: string[] }
): Promise<{ channelId: string; threadTs: string }> {
  const { channelId, threadTs } = await getOrCreateThreadForSession(options.sessionId, options.threadTitle);
  const fallbackText = text;

  const hasButtons = options?.buttonOptions && options.buttonOptions.length > 0;

  if (hasButtons) {
    const opts = options!.buttonOptions!.slice(0, 10); // Slack allows max 10 radio options
    const blocks: Array<{ type: string; text?: { type: string; text: string }; elements?: unknown[] }> = [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text,
        },
      },
      {
        type: "actions",
        elements: [
          {
            type: "radio_buttons" as const,
            action_id: `${ASK_ACTION_PREFIX}${options!.requestId}`,
            options: opts.map((label) => ({
              text: { type: "plain_text" as const, text: label, emoji: true },
              value: label,
            })),
          },
        ],
      },
    ];
    const result = await web.chat.postMessage({
      channel: channelId,
      text: fallbackText,
      thread_ts: threadTs,
      blocks,
    });
    const msgTs = (result.ts ?? result.message?.ts) as string;
    if (!msgTs) throw new Error("Slack did not return message ts");
    return { channelId, threadTs };
  }

  const result = await web.chat.postMessage({
    channel: channelId,
    text: fallbackText,
    thread_ts: threadTs,
  });

  const msgTs = (result.ts ?? result.message?.ts) as string;
  if (!msgTs) throw new Error("Slack did not return message ts");
  return { channelId, threadTs };
}

export function askAndWaitForReply(
  message: string,
  opts: { sessionId: string; threadTitle?: string; options?: string[] }
): Promise<string> {
  return new Promise(async (resolve) => {
    const requestId = nanoid(10);
    const hasOptions = opts.options && opts.options.length > 0;

    const { channelId, threadTs } = await postMessage(message, {
      sessionId: opts.sessionId,
      threadTitle: opts.threadTitle,
      requestId,
      buttonOptions: hasOptions ? opts.options : undefined,
    });

    log("ask sent, waiting for reply", { requestId, channelId, threadTs });

    const timeoutHandle = setTimeout(() => {
      const p = pendingByRequestId.get(requestId);
      if (p) {
        removePending(p);
        resolve(getNoResponseMessage());
      }
    }, ASK_TIMEOUT_SECONDS * 1000);

    const pending: PendingAsk = {
      requestId,
      channelId,
      threadTs,
      resolve,
      timeoutHandle,
    };
    pendingByThreadKey.set(threadKey(channelId, threadTs), pending);
    pendingByRequestId.set(requestId, pending);
  });
}

export async function notify(
  message: string,
  opts: { sessionId: string; threadTitle?: string }
): Promise<void> {
  await postMessage(message, {
    sessionId: opts.sessionId,
    threadTitle: opts.threadTitle,
  });
}

export async function closeSocketMode(): Promise<void> {
  if (socketClient) {
    await socketClient.disconnect();
    socketClient = null;
  }
}
