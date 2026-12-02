import { runStreamableHttpServer } from "@lidless-labs/effect-operator-kit/streamable-http";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { getConfig } from "./config.js";
import { TheHiveClient } from "./client.js";
import { theHiveHttpOptions } from "./http.js";
import { connectTheHiveServer, createTheHiveServer } from "./server.js";

async function main(): Promise<void> {
  const config = getConfig();

  if (!config.verifySsl) {
    console.error(
      "[thehive-mcp] WARNING: THEHIVE_VERIFY_SSL=false - TLS certificate " +
        "validation is disabled for TheHive requests. This exposes connections " +
        "to man-in-the-middle attacks; use only against trusted hosts.",
    );
  }

  const mode = process.env.THEHIVE_TRANSPORT?.trim() || "stdio";
  if (mode === "http") {
    await runStreamableHttpServer(theHiveHttpOptions(config));
  } else if (mode === "stdio") {
    const server = createTheHiveServer(config, new TheHiveClient(config));
    await connectTheHiveServer(server, new StdioServerTransport());
  } else {
    throw new Error("THEHIVE_TRANSPORT must be stdio or http");
  }
}

main().catch((error: unknown) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
