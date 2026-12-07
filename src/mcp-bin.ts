import { serveMcp } from "./mcp-server.js";
import { safeCaughtErrorMessage } from "./safe-error.js";

serveMcp(process.env.THEHIVE_TRANSPORT?.trim() || "stdio").catch((error: unknown) => {
  const secrets = [process.env.THEHIVE_API_KEY?.trim() ?? "", process.env.THEHIVE_HTTP_TOKEN?.trim() ?? ""];
  console.error("Fatal error:", safeCaughtErrorMessage(error, "Unexpected error", secrets));
  process.exitCode = 1;
});
