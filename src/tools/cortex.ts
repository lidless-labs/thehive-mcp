import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  CortexWaitDeadlineError,
  TheHiveRequestTimeoutError,
  withCortexWaitDeadline,
  type TheHiveClient,
} from "../client.js";
import { formatJobResult, formatJson } from "./output.js";
import {
  DESTRUCTIVE_OPEN_WORLD,
  READ_ONLY_OPEN_WORLD,
} from "./annotations.js";
import { registerTool, type ToolSafetyOptions } from "./safety.js";

const entityTypeSchema = z
  .string()
  .regex(/^[A-Za-z_]+$/, "entityType must contain only letters and underscores")
  .describe(
    "Entity type as used by the TheHive Cortex connector (for example case, alert, case_task, case_artifact)",
  );

export function registerCortexTools(
  server: McpServer,
  client: TheHiveClient,
  options: ToolSafetyOptions = {},
): void {
  registerTool(server, options,
    "thehive_list_analyzers",
    "List available Cortex analyzers that can be run on observables",
    {
      dataType: z
        .string()
        .optional()
        .describe("Filter analyzers by observable data type (e.g. ip, domain, hash)"),
    },
    READ_ONLY_OPEN_WORLD,
    async ({ dataType }) => {
      try {
        const analyzers = await client.listAnalyzers(dataType);
        return {
          content: [
            {
              type: "text" as const,
              text: formatJson(analyzers),
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Error listing analyzers: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  registerTool(server, options,
    "thehive_get_observable_enrichment_options",
    "List Cortex analyzers that can enrich a specific observable",
    {
      observableId: z
        .string()
        .describe("The observable ID to find enrichment analyzers for"),
    },
    READ_ONLY_OPEN_WORLD,
    async ({ observableId }) => {
      try {
        const observable = await client.getObservable(observableId);
        const analyzers = await client.listAnalyzers(observable.dataType);
        return {
          content: [
            {
              type: "text" as const,
              text: formatJson(
                {
                  observable: {
                    id: observable._id,
                    dataType: observable.dataType,
                    data: observable.data,
                    tags: observable.tags ?? [],
                    ioc: observable.ioc,
                  },
                  analyzers: analyzers.map((analyzer) => ({
                    id: analyzer.id,
                    name: analyzer.name,
                    version: analyzer.version,
                    description: analyzer.description,
                    cortexIds: analyzer.cortexIds ?? [],
                    dataTypeList: analyzer.dataTypeList ?? [],
                  })),
                },
                              ),
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Error getting enrichment options: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  registerTool(server, options,
    "thehive_run_analyzer",
    "Run a Cortex analyzer on a specific observable. Returns the job ID for tracking.",
    {
      analyzerId: z
        .string()
        .describe("The Cortex analyzer ID to run"),
      cortexId: z
        .string()
        .describe("The Cortex server ID (e.g. 'cortex')"),
      observableId: z
        .string()
        .describe("The observable ID to analyze"),
    },
    DESTRUCTIVE_OPEN_WORLD,
    async ({ analyzerId, cortexId, observableId }) => {
      try {
        const job = await client.runAnalyzer(analyzerId, cortexId, observableId);
        return {
          content: [
            {
              type: "text" as const,
              text: formatJson(job),
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Error running analyzer: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  registerTool(server, options,
    "thehive_run_analyzer_and_wait",
    "Run a Cortex analyzer on an observable and wait up to 50 seconds for a terminal job status",
    {
      analyzerId: z
        .string()
        .describe("The Cortex analyzer ID to run"),
      cortexId: z
        .string()
        .describe("The Cortex server ID (e.g. 'cortex')"),
      observableId: z
        .string()
        .describe("The observable ID to analyze"),
      maxAttempts: z
        .number()
        .int()
        .min(1)
        .max(60)
        .optional()
        .describe("Maximum polling attempts (default: 20, max: 60)"),
      intervalMs: z
        .number()
        .int()
        .min(100)
        .max(10000)
        .optional()
        .describe("Polling interval in milliseconds (default: 2000)"),
    },
    DESTRUCTIVE_OPEN_WORLD,
    async ({ analyzerId, cortexId, observableId, maxAttempts, intervalMs }) => {
      let jobId: string | undefined;
      let status: string | undefined;
      try {
        const { started, completed } = await withCortexWaitDeadline(async (signal) => {
          const started = await client.runAnalyzer(analyzerId, cortexId, observableId, signal);
          if (!started._id) {
            throw new Error("Analyzer job did not return a job ID. Do not resubmit before checking for an existing job.");
          }
          jobId = started._id;
          status = started.status;
          const completed = await client.waitForJob(jobId, {
            maxAttempts, intervalMs, signal, onStatus: (value) => { status = value; },
          });
          return { started, completed };
        });
        return {
          content: [
            {
              type: "text" as const,
              text: formatJobResult(
                { started, completed, summary: summarizeJob(completed) },
                started._id,
                completed.status,
              ),
            },
          ],
        };
      } catch (error) {
        if (jobId) {
          return {
            isError: true,
            content: [{ type: "text" as const, text: formatJson({
              outcome: "uncertain", started: { _id: jobId }, status,
              note: "Analyzer submission succeeded but completion could not be verified. Do not resubmit. Inspect the existing job with thehive_get_job or thehive_wait_for_job.",
            }) }],
          };
        }
        if (error instanceof CortexWaitDeadlineError || error instanceof TheHiveRequestTimeoutError) {
          return {
            isError: true,
            content: [{ type: "text" as const, text: formatJson({
              outcome: "uncertain",
              note: "The analyzer submission timed out before a job ID was received. Do not resubmit before checking for an existing job.",
            }) }],
          };
        }
        return {
          content: [
            {
              type: "text" as const,
              text: `Error running analyzer and waiting: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  registerTool(server, options,
    "thehive_get_job",
    "Get the status and results of a Cortex analyzer job",
    {
      jobId: z
        .string()
        .describe("The Cortex job ID"),
    },
    READ_ONLY_OPEN_WORLD,
    async ({ jobId }) => {
      try {
        const job = await client.getJob(jobId);
        return {
          content: [
            {
              type: "text" as const,
              text: formatJson(job),
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Error getting job: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  registerTool(server, options,
    "thehive_wait_for_job",
    "Wait up to 50 seconds for a Cortex analyzer job to reach a terminal status",
    {
      jobId: z
        .string()
        .describe("The Cortex job ID"),
      maxAttempts: z
        .number()
        .int()
        .min(1)
        .max(60)
        .optional()
        .describe("Maximum polling attempts (default: 20, max: 60)"),
      intervalMs: z
        .number()
        .int()
        .min(100)
        .max(10000)
        .optional()
        .describe("Polling interval in milliseconds (default: 2000)"),
    },
    READ_ONLY_OPEN_WORLD,
    async ({ jobId, maxAttempts, intervalMs }) => {
      let status: string | undefined;
      try {
        const job = await client.waitForJob(jobId, {
          maxAttempts, intervalMs, onStatus: (value) => { status = value; },
        });
        return {
          content: [
            {
              type: "text" as const,
              text: formatJobResult(job, jobId, job.status),
            },
          ],
        };
      } catch (error) {
        if (error instanceof CortexWaitDeadlineError || error instanceof TheHiveRequestTimeoutError || status !== undefined) {
          return {
            isError: true,
            content: [{ type: "text" as const, text: formatJson({
              jobId, status,
              note: "The Cortex job did not reach a verified terminal status. Use thehive_get_job or thehive_wait_for_job to resume with this job ID.",
            }) }],
          };
        }
        return {
          content: [
            {
              type: "text" as const,
              text: `Error waiting for job: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  registerTool(server, options,
    "thehive_summarize_job_report",
    "Fetch a Cortex job and return a compact report summary",
    {
      jobId: z
        .string()
        .describe("The Cortex job ID"),
      includeRawReport: z
        .boolean()
        .optional()
        .describe("Include the raw report object in the response (default: false)"),
    },
    READ_ONLY_OPEN_WORLD,
    async ({ jobId, includeRawReport }) => {
      try {
        const job = await client.getJob(jobId);
        const summary = summarizeJob(job);
        return {
          content: [
            {
              type: "text" as const,
              text: formatJson(
                {
                  ...summary,
                  ...(includeRawReport && { rawReport: job.report }),
                },
                              ),
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Error summarizing job report: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  registerTool(server, options,
    "thehive_list_responders",
    "List Cortex responders available for a case, alert, task, or observable",
    {
      entityType: entityTypeSchema,
      entityId: z.string().min(1).describe("The ID of the entity"),
    },
    READ_ONLY_OPEN_WORLD,
    async ({ entityType, entityId }) => {
      try {
        const responders = await client.listResponders(entityType, entityId);
        return {
          content: [{ type: "text" as const, text: formatJson(responders) }],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Error listing responders: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  registerTool(server, options,
    "thehive_run_responder",
    "Run a Cortex responder on a case, alert, task, or observable. Responders have real-world side effects. Requires THEHIVE_ALLOW_DESTRUCTIVE_TOOLS=true.",
    {
      responderId: z.string().min(1).describe("The Cortex responder ID to run"),
      cortexId: z
        .string()
        .optional()
        .describe("The Cortex server ID (e.g. 'cortex')"),
      objectType: entityTypeSchema.describe(
        "Type of the target object (for example case, alert, case_task, case_artifact)",
      ),
      objectId: z.string().min(1).describe("The ID of the target object"),
      parameters: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("Responder-specific parameters"),
      tlp: z
        .number()
        .int()
        .min(0)
        .max(4)
        .optional()
        .describe("TLP 2.0 to apply to the action: 0=Clear, 1=Green, 2=Amber, 3=Amber+Strict, 4=Red"),
    },
    DESTRUCTIVE_OPEN_WORLD,
    async ({ responderId, cortexId, objectType, objectId, parameters, tlp }) => {
      try {
        const action = await client.runResponder({
          responderId,
          ...(cortexId !== undefined && { cortexId }),
          objectType,
          objectId,
          ...(parameters !== undefined && { parameters }),
          ...(tlp !== undefined && { tlp }),
        });
        return {
          content: [{ type: "text" as const, text: formatJson(action) }],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Error running responder: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  registerTool(server, options,
    "thehive_list_actions",
    "List past Cortex responder actions run on a case, alert, task, or observable",
    {
      entityType: entityTypeSchema,
      entityId: z.string().min(1).describe("The ID of the entity"),
    },
    READ_ONLY_OPEN_WORLD,
    async ({ entityType, entityId }) => {
      try {
        const actions = await client.listActions(entityType, entityId);
        return {
          content: [{ type: "text" as const, text: formatJson(actions) }],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Error listing actions: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          isError: true,
        };
      }
    },
  );
}

function summarizeJob(job: {
  _id: string;
  analyzerId?: string;
  analyzerName?: string;
  status?: string;
  report?: Record<string, unknown>;
}): Record<string, unknown> {
  const report = job.report ?? {};
  return {
    jobId: job._id,
    analyzerId: job.analyzerId,
    analyzerName: job.analyzerName,
    status: job.status,
    verdict: findFirstString(report, ["verdict", "level", "severity", "status"]),
    summary: findFirstString(report, ["summary", "message", "description", "full"]),
    taxonomies: Array.isArray(report.taxonomies) ? report.taxonomies : undefined,
    hasArtifacts: Array.isArray(report.artifacts) && report.artifacts.length > 0,
    artifactCount: Array.isArray(report.artifacts) ? report.artifacts.length : 0,
  };
}

function findFirstString(value: unknown, keys: string[]): string | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }

  for (const [key, child] of Object.entries(value)) {
    if (keys.includes(key) && typeof child === "string" && child.trim()) {
      return child;
    }
  }

  for (const child of Object.values(value)) {
    const found = findFirstString(child, keys);
    if (found) {
      return found;
    }
  }

  return undefined;
}
