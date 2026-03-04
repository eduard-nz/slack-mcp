import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  askUserViaSlackSchema,
  handleAskUserViaSlack,
  notifySlackSchema,
  handleNotifySlack,
} from "./tools.js";
import {
  initSlack,
  startSocketMode,
  closeSocketMode,
} from "./slack.js";

async function main() {
  initSlack();
  await startSocketMode();

  const server = new McpServer({
    name: "slack-mcp",
    version: "0.1.0",
  });

  server.registerTool(
    "ask_user_via_slack",
    {
      title: askUserViaSlackSchema.title,
      description: askUserViaSlackSchema.description,
      inputSchema: askUserViaSlackSchema.inputSchema,
    },
    async (args) =>
      handleAskUserViaSlack(args as {
        message: string;
        session_id: string;
        thread_title?: string;
        options?: string[];
      })
  );

  server.registerTool(
    "notify_slack",
    {
      title: notifySlackSchema.title,
      description: notifySlackSchema.description,
      inputSchema: notifySlackSchema.inputSchema,
    },
    async (args) =>
      handleNotifySlack(args as {
        message: string;
        session_id: string;
        thread_title?: string;
      })
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);

  process.on("SIGINT", async () => {
    await closeSocketMode();
    process.exit(0);
  });
  process.on("SIGTERM", async () => {
    await closeSocketMode();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
