import { createRequire } from "node:module";
import { boundResult } from "@lidless-labs/effect-operator-kit";
import { getStreamableHttpPostBudget } from "@lidless-labs/effect-operator-kit/streamable-http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { isJSONRPCErrorResponse, isJSONRPCRequest, isJSONRPCResultResponse } from "@modelcontextprotocol/sdk/types.js";
import type { TheHiveConfig } from "./config.js";
import type { TheHiveClient } from "./client.js";
import { StdioToolCallBudget, stdioDeadlineResult, stdioToolCallBudget } from "./tool-budget.js";
import { MAX_OUTPUT_BYTES } from "./tools/output.js";
import { registerCaseTools } from "./tools/cases.js";
import { registerAlertTools } from "./tools/alerts.js";
import { registerSimilarTools } from "./tools/similar.js";
import { registerAlertDetailTools } from "./tools/alert-details.js";
import { registerTaskTools } from "./tools/tasks.js";
import { registerObservableTools } from "./tools/observables.js";
import { registerTaskLogTools } from "./tools/task-logs.js";
import { registerCommentTools } from "./tools/comments.js";
import { registerUserTools } from "./tools/users.js";
import { registerCortexTools } from "./tools/cortex.js";
import { registerStatusTools } from "./tools/status.js";
import { registerQueryTools } from "./tools/query.js";
import { registerTemplateTools } from "./tools/templates.js";
import { registerResources } from "./resources.js";
import { registerPrompts } from "./prompts.js";

const require = createRequire(import.meta.url);
const packageJson = require("../package.json") as { version?: string };
export const packageVersion = packageJson.version ?? "0.0.0";

export function createTheHiveServer(config: TheHiveConfig, client: TheHiveClient): McpServer {
  const server = new McpServer({
    name: "thehive-mcp",
    version: packageVersion,
    description:
      "MCP server for TheHive - security incident response platform. Provides tools for managing cases, alerts, tasks, observables, and incident response workflows.",
  });

  registerCaseTools(server, client, {
    allowDestructiveTools: config.allowDestructiveTools,
  });
  registerAlertTools(server, client, {
    allowDestructiveTools: config.allowDestructiveTools,
  });
  registerSimilarTools(server, client, config);
  registerAlertDetailTools(server, client, config);
  registerTaskTools(server, client, config);
  registerObservableTools(server, client, config);
  registerTaskLogTools(server, client, config);
  registerCommentTools(server, client, config);
  registerUserTools(server, client, config);
  registerCortexTools(server, client, {
    allowDestructiveTools: config.allowDestructiveTools,
  });
  registerStatusTools(server, client, config);
  registerQueryTools(server, client, {
    enableRawQuery: config.enableRawQuery,
  });
  registerTemplateTools(server, client, config);
  registerResources(server, client);
  registerPrompts(server);

  return server;
}

/** Apply the same wire policy to both transports. */
export async function connectTheHiveServer(server: McpServer, transport: Transport): Promise<void> {
  if (transport instanceof StdioServerTransport) {
    const start = transport.start.bind(transport);
    transport.start = () => {
      // The SDK installs its message handler before starting the transport.
      const dispatch = transport.onmessage;
      transport.onmessage = (message) => {
        if (isJSONRPCRequest(message) && message.method === "tools/call") {
          const budget = new StdioToolCallBudget(message.id);
          return stdioToolCallBudget.run(budget, () => dispatch?.(message));
        }
        dispatch?.(message);
      };
      return start();
    };
  }

  const send = transport.send.bind(transport);
  transport.send = (message, options) => {
    const stdioBudget = stdioToolCallBudget.getStore();
    const isStdioToolReply = stdioBudget && (isJSONRPCResultResponse(message) || isJSONRPCErrorResponse(message))
      && message.id === stdioBudget.requestId;
    const finish = (reply: typeof message) => {
      if (!isStdioToolReply) return send(reply, options);
      const expired = stdioBudget.remainingMs() === 0;
      stdioBudget.finish();
      return send(expired ? { jsonrpc: "2.0", id: stdioBudget.requestId, result: stdioDeadlineResult() } : reply, options);
    };
    if ((isStdioToolReply && stdioBudget.remainingMs() === 0) || !isJSONRPCResultResponse(message)) {
      return finish(message);
    }
    const budget = getStreamableHttpPostBudget();
    if (budget?.remainingMs() === 0) return Promise.resolve();

    const { result } = message;
    if (Array.isArray(result.content)) {
      // TheHive tool replies are text-only. Include escaping, metadata and the
      // content envelope in the cap, including tool errors produced by the SDK.
      return finish({ ...message, result: boundResult({ ...result, content: result.content }, MAX_OUTPUT_BYTES) });
    }
    if (Array.isArray(result.tools)) {
      // Some clients reject the draft-07 $schema that the SDK stamps on tools.
      for (const tool of result.tools) {
        if (tool?.inputSchema) delete tool.inputSchema.$schema;
        if (tool?.outputSchema) delete tool.outputSchema.$schema;
      }
    }
    return finish(message);
  };
  await server.connect(transport);
}
