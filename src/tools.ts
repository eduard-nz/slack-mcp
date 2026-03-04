import { z } from "zod";
import {
  askAndWaitForReply,
  notify as slackNotify,
} from "./slack.js";

export const askUserViaSlackSchema = {
  title: "Ask user via Slack",
  description:
    "Send a question or prompt to the user in Slack (DM or private channel) and wait for their reply. Use this when you need a decision, confirmation, or free-form answer from the user. Replies are returned to you so you can continue. If the user does not reply within the timeout (default 15 min), you receive a no-response message and control returns to you. All messages for the same session_id go to one Slack thread.",
  inputSchema: z.object({
    message: z.string().describe("The question or prompt to send to the user in Slack."),
    session_id: z.string().describe("Stable identifier for this agent session. Use the same value for the whole session so all messages stay in one Slack thread."),
    thread_title: z
      .string()
      .optional()
      .describe("Short task description shown as the bold thread title when the thread is created (first message for this session only)."),
    options: z
      .array(z.string())
      .optional()
      .describe("Optional list of choices to show as a numbered list (e.g. ['Option A', 'Option B'])."),
  }),
};

export async function handleAskUserViaSlack(args: {
  message: string;
  session_id: string;
  thread_title?: string;
  options?: string[];
}): Promise<{ content: Array<{ type: "text"; text: string }> }> {
  const reply = await askAndWaitForReply(args.message, {
    sessionId: args.session_id,
    threadTitle: args.thread_title,
    options: args.options,
  });
  return {
    content: [{ type: "text" as const, text: reply }],
  };
}

export const notifySlackSchema = {
  title: "Notify Slack",
  description:
    "Send a one-way message to Slack (DM or private channel) without waiting for a reply. Use for status updates or to notify the user when you finish a task (e.g. 'I\'ve finished. You can give me more work.'). All messages for the same session_id go to one Slack thread.",
  inputSchema: z.object({
    message: z.string().describe("The message to send to Slack."),
    session_id: z.string().describe("Stable identifier for this agent session. Use the same value for the whole session so all messages stay in one Slack thread."),
    thread_title: z
      .string()
      .optional()
      .describe("Short task description shown as the bold thread title when the thread is created (first message for this session only)."),
  }),
};

export async function handleNotifySlack(args: {
  message: string;
  session_id: string;
  thread_title?: string;
}): Promise<{ content: Array<{ type: "text"; text: string }> }> {
  await slackNotify(args.message, {
    sessionId: args.session_id,
    threadTitle: args.thread_title,
  });
  return {
    content: [{ type: "text" as const, text: "Message sent to Slack." }],
  };
}
