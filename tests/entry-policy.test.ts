import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assertToolAnnotations } from "@lidless-labs/effect-operator-kit";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const expectedTools = [
  "thehive_add_case_tags",
  "thehive_assign_case",
  "thehive_bulk_assign_cases",
  "thehive_bulk_close_cases",
  "thehive_case_timeline_summary",
  "thehive_close_case",
  "thehive_create_alert",
  "thehive_create_alert_comment",
  "thehive_create_alert_observable",
  "thehive_create_case",
  "thehive_create_comment",
  "thehive_create_observable",
  "thehive_create_observable_bulk",
  "thehive_create_task",
  "thehive_create_task_log",
  "thehive_delete_alert",
  "thehive_delete_case",
  "thehive_get_alert",
  "thehive_get_case",
  "thehive_get_current_user",
  "thehive_get_job",
  "thehive_get_observable",
  "thehive_get_observable_enrichment_options",
  "thehive_get_similar_alerts",
  "thehive_get_similar_cases",
  "thehive_get_task",
  "thehive_list_actions",
  "thehive_list_alert_comments",
  "thehive_list_alert_observables",
  "thehive_list_alerts",
  "thehive_list_analyzers",
  "thehive_list_case_templates",
  "thehive_list_cases",
  "thehive_list_comments",
  "thehive_list_observables",
  "thehive_list_responders",
  "thehive_list_task_logs",
  "thehive_list_tasks",
  "thehive_list_users",
  "thehive_merge_cases",
  "thehive_promote_alert",
  "thehive_query",
  "thehive_remove_case_tags",
  "thehive_run_analyzer",
  "thehive_run_analyzer_and_wait",
  "thehive_run_responder",
  "thehive_search_cases",
  "thehive_search_observables",
  "thehive_set_case_flag",
  "thehive_status",
  "thehive_summarize_job_report",
  "thehive_update_alert",
  "thehive_update_case",
  "thehive_update_case_custom_fields",
  "thehive_update_observable",
  "thehive_update_task",
  "thehive_wait_for_job",
];

// Exercise the real entry point with all HTTP replaced inside the child process.
// The tool schema supplies the inventory. No incident instance or socket is used.
describe("entry point mutation policy", () => {
  const approvalRequired = [
    "thehive_delete_case",
    "thehive_delete_alert",
    "thehive_merge_cases",
    "thehive_bulk_assign_cases",
    "thehive_bulk_close_cases",
    "thehive_promote_alert",
  ];
  const cortexSubmissions = [
    "thehive_run_analyzer",
    "thehive_run_analyzer_and_wait",
    "thehive_run_responder",
  ];
  const cortexReads = [
    "thehive_list_analyzers",
    "thehive_get_observable_enrichment_options",
    "thehive_get_job",
    "thehive_wait_for_job",
    "thehive_summarize_job_report",
    "thehive_list_responders",
    "thehive_list_actions",
  ];

  it.each(["disabled", "preview", "unconfirmed"])("enforces %s for every advertised mutation", async (mode) => {
    const preload = "globalThis.fetch=async()=>{process.stderr.write('UNEXPECTED_FETCH\\n');throw new Error('offline test transport')};";
    const packedBin = process.env.THEHIVE_TEST_PACKED_BIN;
    const preloadUrl = `data:text/javascript,${encodeURIComponent(preload)}`;
    const transport = new StdioClientTransport({
      command: packedBin ?? process.execPath,
      args: packedBin ? [] : ["--import", "tsx", "--import", preloadUrl, "src/index.ts"],
      env: {
        ...(packedBin ? { NODE_OPTIONS: `--import=${preloadUrl}` } : {}),
        THEHIVE_URL: "https://thehive.example.com", THEHIVE_API_KEY: "fixture",
        ...(mode === "disabled" ? {} : { THEHIVE_ALLOW_DESTRUCTIVE_TOOLS: "true" }),
      },
      stderr: "pipe",
    });
    let stderr = "";
    transport.stderr?.on("data", (chunk) => { stderr += chunk.toString(); });
    const client = new Client({ name: "entry-policy", version: "0" });
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      assertToolAnnotations(new Map(tools.map(({ name, annotations }) => [name, annotations])));
      expect(tools.map(({ name }) => name).sort()).toEqual(expectedTools);
      if (packedBin && mode === "disabled") {
        const manifestPath = process.env.THEHIVE_TEST_PACKED_MANIFEST;
        if (!manifestPath) throw new Error("Installed package manifest path is required");
        const installed = JSON.parse(readFileSync(manifestPath, "utf8"));
        const source = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
        expect(installed.version).toBe(source.version);
        expect(client.getServerVersion()).toMatchObject({
          name: installed.name,
          version: installed.version,
        });
        console.log(`Installed MCP announced ${client.getServerVersion()?.version} with ${tools.length} tools`);
      }
      const annotationsOf = (name: string) => tools.find((tool) => tool.name === name)?.annotations;
      for (const tool of tools) {
        const hasMutationControls = tool.inputSchema.properties?.dryRun !== undefined;
        expect(tool.annotations?.readOnlyHint, tool.name).toBe(!hasMutationControls);
        expect(typeof tool.annotations?.destructiveHint, tool.name).toBe("boolean");
        if (!hasMutationControls) expect(tool.annotations?.destructiveHint, tool.name).toBe(false);
      }
      for (const name of approvalRequired) {
        expect(annotationsOf(name), name).toMatchObject({ readOnlyHint: false, destructiveHint: true });
      }
      for (const name of cortexSubmissions) {
        expect(annotationsOf(name), name).toMatchObject({
          readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true,
        });
      }
      for (const name of cortexReads) {
        expect(annotationsOf(name), name).toMatchObject({
          readOnlyHint: true, destructiveHint: false, openWorldHint: true,
        });
      }
      for (const toolName of ["thehive_create_observable", "thehive_create_alert_observable"]) {
        const dataTypeSchema = tools.find((tool) => tool.name === toolName)?.inputSchema.properties?.dataType;
        expect(dataTypeSchema, toolName).toMatchObject({
          type: "string",
          minLength: 1,
          maxLength: 64,
          description: expect.stringContaining("1 to 64 well-formed Unicode code points"),
        });
        expect(dataTypeSchema, toolName).not.toHaveProperty("pattern");
      }
      const mutations = tools.filter((tool) => tool.inputSchema.properties?.dryRun);
      expect(mutations).toHaveLength(28);
      for (const tool of mutations) {
        // Supply required fields according to the actual advertised JSON schema.
        function sample(schema: any): unknown {
          if (schema.enum) return schema.enum[0];
          if (schema.type === "boolean") return false;
          if (schema.type === "number" || schema.type === "integer") return schema.minimum ?? 1;
          if (schema.type === "array") return Array.from({ length: Math.max(2, schema.minItems ?? 0) }, () => sample(schema.items));
          if (schema.type === "object") return Object.fromEntries((schema.required ?? []).map((key: string) => [key, sample(schema.properties[key])]));
          return "fixture";
        }
        const args = sample(tool.inputSchema) as Record<string, unknown>;
        const result = await client.callTool({ name: tool.name, arguments: {
          ...args, ...(mode !== "preview" ? { dryRun: false } : {}),
          ...(mode === "disabled" ? { confirm: true } : {}),
        } });
        const text = (result.content as { text: string }[])[0].text;
        if (mode === "preview") {
          expect(result.isError, tool.name).not.toBe(true);
          expect(JSON.parse(text).data.dryRun, tool.name).toBe(true);
        } else {
          expect(result.isError, tool.name).toBe(true);
          expect(text, tool.name).toContain(mode === "disabled" ? "is disabled" : "confirm=true");
        }
      }
      expect(stderr).not.toContain("UNEXPECTED_FETCH");
    } finally {
      await client.close();
    }
  });

  it("caps serialized tool results including UTF-8 and JSON escaping", async () => {
    const fixture = JSON.stringify('\\"🙂');
    const preload = `globalThis.fetch = async () => Response.json({ description: (${fixture}).repeat(10_000) });`;
    const packedBin = process.env.THEHIVE_TEST_PACKED_BIN;
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        ...(packedBin ? [] : ["--import", "tsx"]),
        "--import", `data:text/javascript,${encodeURIComponent(preload)}`,
        packedBin ?? "src/index.ts",
      ],
      env: { THEHIVE_URL: "https://thehive.example.com", THEHIVE_API_KEY: "fixture" },
    });
    const client = new Client({ name: "entry-result", version: "0" });
    try {
      await client.connect(transport);
      const result = await client.callTool({ name: "thehive_get_case", arguments: { caseId: "fixture" } });
      expect(result.isError).not.toBe(true);
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(90_000);
      expect(JSON.parse((result.content as { text: string }[])[0].text)).toMatchObject({
        provenance: { trust: "untrusted" }, data: { truncated: true },
      });
    } finally {
      await client.close();
    }
  });

  it("shares one deadline across consecutive default stdio requests and reply preparation", async () => {
    const preload = `
      let now = 0;
      const timers = new Map();
      const realSetTimeout = globalThis.setTimeout;
      const realClearTimeout = globalThis.clearTimeout;
      Object.defineProperty(performance, 'now', { value: () => now });
      globalThis.setTimeout = (callback, delay, ...args) => {
        if (![30000, 50000, 55000].includes(delay)) return realSetTimeout(callback, delay, ...args);
        const timer = { unref() { return this; } };
        timers.set(timer, { due: now + delay, start: now, callback: () => callback(...args) });
        return timer;
      };
      globalThis.clearTimeout = (timer) => {
        if (!timers.delete(timer)) realClearTimeout(timer);
      };
      const advance = (target) => {
        for (const [timer, entry] of [...timers].sort((a, b) => a[1].due - b[1].due)) {
          if (entry.due > target || !timers.delete(timer)) continue;
          now = entry.due;
          entry.callback();
        }
        now = target;
      };
      let analyzerCalls = 0;
      let abortedAt;
      const byteLength = Buffer.byteLength;
      Buffer.byteLength = (value, encoding) => {
        if (typeof value === 'string' && value.startsWith('{"content":') && value.includes('slow-reply')) {
          now += 55000;
        }
        return byteLength(value, encoding);
      };
      globalThis.fetch = async (url, { signal }) => {
        if (url.endsWith('/observable/slow')) {
          now += 29000;
          return Response.json({ _id: 'slow', dataType: 'ip' });
        }
        if (url.endsWith('/analyzer/type/ip')) {
          analyzerCalls++;
          return new Promise((resolve, reject) => {
            signal.addEventListener('abort', () => { abortedAt = now; }, { once: true });
            setImmediate(() => {
              advance(now + 26000);
              setImmediate(() => {
                if (signal.aborted) reject(signal.reason);
                else resolve(Response.json([]));
              });
            });
          });
        }
        if (url.endsWith('/observable/expired')) {
          now += 55000;
          return Response.json({ _id: 'expired', dataType: 'ip' });
        }
        if (url.endsWith('/case/reply')) return Response.json({ title: 'slow-reply' });
        if (url.endsWith('/case/next')) {
          now += 1;
          return Response.json({ title: 'independent call' });
        }
        if (url.endsWith('/status')) {
          return Response.json({ analyzerCalls, abortedAt, staleTimers: [...timers.values()].filter(t => t.start < now).length });
        }
        throw new Error('offline fixture');
      };
    `;
    const packedBin = process.env.THEHIVE_TEST_PACKED_BIN;
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        ...(packedBin ? [] : ["--import", "tsx"]),
        "--import", `data:text/javascript,${encodeURIComponent(preload)}`,
        packedBin ?? "src/index.ts",
      ],
      env: { THEHIVE_URL: "https://thehive.example.com", THEHIVE_API_KEY: "fixture" },
    });
    const client = new Client({ name: "entry-deadline", version: "0" });
    const text = (result: Awaited<ReturnType<typeof client.callTool>>) =>
      (result.content as { text: string }[])[0].text;
    try {
      await client.connect(transport);
      const slow = await client.callTool({
        name: "thehive_get_observable_enrichment_options", arguments: { observableId: "slow" },
      });
      expect(slow.isError).toBe(true);
      expect(text(slow)).toContain("55-second deadline");
      const expired = await client.callTool({
        name: "thehive_get_observable_enrichment_options", arguments: { observableId: "expired" },
      });
      expect(expired.isError).toBe(true);
      expect(text(expired)).toContain("55-second deadline");
      const reply = await client.callTool({ name: "thehive_get_case", arguments: { caseId: "reply" } });
      expect(reply.isError).toBe(true);
      expect(text(reply)).toContain("55-second deadline");
      const next = await client.callTool({ name: "thehive_get_case", arguments: { caseId: "next" } });
      expect(next.isError).not.toBe(true);
      expect(JSON.parse(text(next)).data).toMatchObject({ title: "independent call" });
      const status = await client.callTool({ name: "thehive_status" });
      expect(JSON.parse(text(status)).data).toMatchObject({ analyzerCalls: 1, abortedAt: 55_000, staleTimers: 0 });
    } finally {
      await client.close();
    }
  });

  it("starts the opt-in HTTP entry point with bearer authentication", async () => {
    const packedBin = process.env.THEHIVE_TEST_PACKED_BIN;
    const token = "example-fixture-token".repeat(2);
    const child = spawn(process.execPath, [
      ...(packedBin ? [] : ["--import", "tsx"]), packedBin ?? "src/index.ts",
    ], {
      env: {
        THEHIVE_URL: "https://thehive.example.com", THEHIVE_API_KEY: "fixture",
        THEHIVE_TRANSPORT: "http", THEHIVE_HTTP_PORT: "0", THEHIVE_HTTP_TOKEN: token,
      },
      stdio: ["ignore", "ignore", "pipe"],
    });
    const stopped = once(child, "exit");
    const signal = AbortSignal.timeout(3_000);
    try {
      const [startup] = await once(child.stderr, "data", { signal });
      const url = String(startup).match(/HTTP listening on (\S+)/)?.[1];
      expect(url).toBeDefined();
      const response = await fetch(url!, {
        method: "POST", signal,
        headers: {
          accept: "application/json, text/event-stream", "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "initialize",
          params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "fixture", version: "0" } },
        }),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ result: { serverInfo: { name: "thehive-mcp" } } });
    } finally {
      child.kill();
      await stopped;
    }
  });
});
