import { serveMcp } from "./mcp-server.js";
import { safeCaughtErrorMessage } from "./safe-error.js";

serveMcp().catch((error: unknown) => {
  console.error("Fatal error:", safeCaughtErrorMessage(error, "Unexpected error", [process.env.THEHIVE_API_KEY?.trim() ?? ""]));
  process.exitCode = 1;
});
