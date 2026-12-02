import type { StreamableHttpOptions } from "@lidless-labs/effect-operator-kit/streamable-http";
import { TheHiveClient } from "./client.js";
import type { TheHiveConfig } from "./config.js";
import { connectTheHiveServer, createTheHiveServer } from "./server.js";

export function theHiveHttpOptions(
  config: TheHiveConfig,
  env: NodeJS.ProcessEnv = process.env,
): StreamableHttpOptions {
  return {
    name: "thehive-mcp",
    envPrefix: "THEHIVE_HTTP",
    env: {
      THEHIVE_HTTP_PORT: env.THEHIVE_HTTP_PORT,
      THEHIVE_HTTP_TOKEN: env.THEHIVE_HTTP_TOKEN,
    },
    host: "127.0.0.1",
    requestProfile: "strict",
    distinctFrom: [config.apiKey],
    postTimeoutMs: 55_000,
    createServer: () => {
      const client = new TheHiveClient(config);
      const server = createTheHiveServer(config, client);
      return {
        server: {
          connect: (transport) => connectTheHiveServer(server, transport),
          close: () => server.close(),
        },
        dispose: () => client.close(),
      };
    },
  };
}
