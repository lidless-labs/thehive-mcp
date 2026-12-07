import { AsyncLocalStorage } from "node:async_hooks";
import { getStreamableHttpPostBudget } from "@lidless-labs/effect-operator-kit/streamable-http";
import type { CallToolResult, RequestId } from "@modelcontextprotocol/sdk/types.js";

const STDIO_TOOL_CALL_MS = 55_000;
const deadlineMessage = "TheHive tool call exceeded its 55-second deadline.";

export function stdioDeadlineResult(): CallToolResult {
  return { isError: true, content: [{ type: "text", text: deadlineMessage }] };
}

export class StdioToolCallBudget {
  private readonly controller = new AbortController();
  private readonly deadline = performance.now() + STDIO_TOOL_CALL_MS;
  private timer: ReturnType<typeof setTimeout>;
  readonly signal = this.controller.signal;

  constructor(readonly requestId: RequestId) {
    this.timer = this.schedule(STDIO_TOOL_CALL_MS);
  }

  remainingMs(): number {
    if (this.signal.aborted) return 0;
    const remaining = Math.max(0, this.deadline - performance.now());
    if (remaining === 0) this.finish(new DOMException(deadlineMessage, "TimeoutError"));
    return remaining;
  }

  finish(reason?: unknown): void {
    clearTimeout(this.timer);
    this.controller.abort(reason);
  }

  private schedule(delay: number): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      const remaining = this.remainingMs();
      if (remaining > 0) this.timer = this.schedule(Math.ceil(remaining));
    }, delay).unref();
  }

  async run(handler: () => Promise<CallToolResult>, requestSignal?: AbortSignal): Promise<CallToolResult> {
    if (requestSignal?.aborted) this.finish();
    if (this.remainingMs() === 0) return stdioDeadlineResult();

    const cancel = () => this.finish();
    let interrupt!: () => void;
    const interrupted = new Promise<CallToolResult>((resolve) => {
      interrupt = () => resolve(stdioDeadlineResult());
    });
    this.signal.addEventListener("abort", interrupt, { once: true });
    requestSignal?.addEventListener("abort", cancel, { once: true });
    try {
      return await Promise.race([handler(), interrupted]);
    } finally {
      this.signal.removeEventListener("abort", interrupt);
      requestSignal?.removeEventListener("abort", cancel);
    }
  }
}

export const stdioToolCallBudget = new AsyncLocalStorage<StdioToolCallBudget>();

export function getToolCallBudget() {
  return getStreamableHttpPostBudget() ?? stdioToolCallBudget.getStore();
}
