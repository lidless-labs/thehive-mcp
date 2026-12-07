import { afterEach, describe, expect, it, vi } from "vitest";
import { createStreamableHttpServer } from "@lidless-labs/effect-operator-kit/streamable-http";
import { theHiveHttpOptions } from "../src/http.js";

const localFetch = globalThis.fetch;
const config = {
  url: "https://thehive.example.com",
  apiKey: "fixture",
  verifySsl: true,
  timeout: 120_000,
  allowDestructiveTools: false,
  enableRawQuery: false,
};
const token = "example-fixture-token".repeat(2);
const env = { THEHIVE_HTTP_PORT: "0", THEHIVE_HTTP_TOKEN: token };
const protocolVersion = "2025-03-26";

const createTheHiveHttpServer = (settings: typeof config, environment: NodeJS.ProcessEnv) =>
  createStreamableHttpServer(theHiveHttpOptions(settings, environment));

async function open(settings = config) {
  const server = await createTheHiveHttpServer(settings, env);
  const headers = new Headers({
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    "mcp-protocol-version": protocolVersion,
    authorization: `Bearer ${token}`,
  });
  const post = (method: string, params: unknown, id?: number, signal?: AbortSignal) =>
    localFetch(server.url, {
      method: "POST", headers, signal,
      body: JSON.stringify({ jsonrpc: "2.0", method, params, id }),
    });
  const init = await post("initialize", { protocolVersion, clientInfo: { name: "fixture", version: "0" }, capabilities: {} }, 1);
  await init.json();
  const session = init.headers.get("mcp-session-id");
  if (!init.ok || !session) {
    await server.close();
    throw new Error(`Fixture session initialization failed (${init.status})`);
  }
  headers.set("mcp-session-id", session);
  await (await post("notifications/initialized", {})).text();
  const call = (id: number, signal?: AbortSignal) => post("tools/call", {
    name: "thehive_get_observable_enrichment_options", arguments: { observableId: "fixture" },
  }, id, signal);
  return { server, post, call };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("TheHive Streamable HTTP", () => {
  it("binds to loopback and requires a separate bearer token", async () => {
    await expect(createTheHiveHttpServer(config, { THEHIVE_HTTP_PORT: "0" })).rejects.toThrow(/TOKEN is required/);
    await expect(createTheHiveHttpServer({ ...config, apiKey: token }, env)).rejects.toThrow(/must differ/);
    const { server } = await open();
    try {
      expect(server.host).toBe("127.0.0.1");
      const denied = await localFetch(server.url, { method: "POST" });
      expect(denied.status).toBe(401);
      await denied.text();
    } finally {
      await server.close();
    }
  });

  it("checks the deadline again after preparing a tool reply", async () => {
    const { server, call } = await open();
    const now = performance.now.bind(performance);
    const stringify = JSON.stringify.bind(JSON);
    let preparationTime = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now() + preparationTime);
    vi.spyOn(JSON, "stringify").mockImplementation((value, replacer, space) => {
      const serialized = stringify(value, replacer as never, space);
      if (value && Array.isArray(value.content)) preparationTime = 55_000;
      return serialized;
    });
    vi.stubGlobal("fetch", vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ _id: "fixture", dataType: "domain" }))
      .mockResolvedValueOnce(Response.json([])));
    try {
      expect(await (await call(2)).json()).toMatchObject({ id: 2, error: { message: "POST deadline exceeded" } });
      expect(preparationTime).toBe(55_000);
    } finally {
      await server.close();
    }
  });

  it("shares the POST deadline across consecutive upstream requests and resets it for the next POST", async () => {
    const { server, call } = await open();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const fetchUpstream = vi.fn<typeof fetch>();
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    fetchUpstream.mockImplementationOnce(async () => {
      markStarted();
      await new Promise((resolve) => setTimeout(resolve, 40_000));
      return Response.json({ _id: "fixture", dataType: "domain" });
    });
    let secondSignal: AbortSignal | undefined;
    fetchUpstream.mockImplementationOnce((_url, options) => {
      secondSignal = options?.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        secondSignal?.addEventListener("abort", () => reject(secondSignal?.reason), { once: true });
      });
    });
    vi.stubGlobal("fetch", fetchUpstream);

    try {
      const pending = call(2);
      await started;
      await vi.advanceTimersByTimeAsync(40_000);
      expect(secondSignal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(14_999);
      expect(secondSignal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(secondSignal?.aborted).toBe(true);
      expect(await (await pending).json()).toMatchObject({ id: 2, error: { message: "POST deadline exceeded" } });

      fetchUpstream.mockResolvedValueOnce(Response.json({ _id: "fixture", dataType: "domain" }));
      fetchUpstream.mockResolvedValueOnce(Response.json([]));
      const next = await (await call(3)).json();
      expect(next).toMatchObject({ id: 3, result: { content: [{ type: "text" }] } });
      expect(fetchUpstream).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
      await server.close();
    }
  });

  it.each(["cancel", "disconnect"] as const)("aborts the upstream request on %s", async (action) => {
    const { server, post, call } = await open();
    const connection = new AbortController();
    let upstreamSignal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockImplementation((_url, options) => {
      upstreamSignal = options?.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        upstreamSignal?.addEventListener("abort", () => reject(upstreamSignal?.reason), { once: true });
      });
    }));
    try {
      const pending = call(2, connection.signal);
      const reply = action === "cancel"
        ? expect(pending.then((response) => response.json())).resolves.toMatchObject({ id: 2, error: { message: "Request cancelled" } })
        : expect(pending).rejects.toThrow(/abort/i);
      await vi.waitFor(() => expect(upstreamSignal?.aborted).toBe(false));
      if (action === "cancel") {
        const notification = await post("notifications/cancelled", { requestId: 2 });
        expect(notification.status).toBe(202);
        await notification.text();
      } else {
        connection.abort();
      }
      await reply;
      await vi.waitFor(() => expect(upstreamSignal?.aborted).toBe(true));
    } finally {
      await server.close();
    }
  });

  it("returns a known analyzer job ID when request handling consumes part of the POST budget", async () => {
    const { server, post } = await open({ ...config, allowDestructiveTools: true });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const parse = JSON.parse.bind(JSON);
    vi.spyOn(JSON, "parse").mockImplementationOnce((text, reviver) => {
      vi.advanceTimersByTime(10_000);
      return parse(text, reviver);
    });
    let markPolling!: () => void;
    const polling = new Promise<void>((resolve) => { markPolling = resolve; });
    const upstream = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ _id: "~job", status: "InProgress" }))
      .mockImplementationOnce((_url, options) => new Promise((_resolve, reject) => {
        const signal = options?.signal;
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
        markPolling();
      }));
    vi.stubGlobal("fetch", upstream);

    try {
      const pending = post("tools/call", {
        name: "thehive_run_analyzer_and_wait",
        arguments: { analyzerId: "fixture", cortexId: "fixture", observableId: "fixture", dryRun: false, confirm: true },
      }, 2);
      await polling;
      await vi.advanceTimersByTimeAsync(45_000);
      const reply = await (await pending).json();
      expect(reply).toMatchObject({ id: 2, result: { isError: true, content: [{ type: "text" }] } });
      expect(parse(reply.result.content[0].text).data).toMatchObject({
        started: { _id: "~job" }, status: "InProgress",
      });
    } finally {
      vi.useRealTimers();
      await server.close();
    }
  });
});
