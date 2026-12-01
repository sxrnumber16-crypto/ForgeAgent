import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Agent } from "../src/agent-core/agent.js";
import { MockProvider } from "../src/providers/mock.js";
import type {
  CompletionRequest,
  CompletionResponse,
  ConnectionReport,
  ModelProvider,
} from "../src/providers/types.js";
import { LIMITS } from "../src/shared/limits.js";
import { makeContext, makeTempWorkspace } from "./helpers.js";

const NODE = process.execPath;
const CHECK_SCRIPT =
  "process.exit(require('node:fs').readFileSync('answer.txt', 'utf8') === '42' ? 0 : 1)";

/**
 * A provider that behaves like a model doing a real repair: run the check
 * (fails — answer.txt is missing), propose a fix, apply it (reading the
 * proposal id out of the real tool result), re-run the check (passes),
 * then report. Everything it drives is the real tool pipeline.
 */
class RepairProvider implements ModelProvider {
  readonly id = "repair-test";
  readonly isLocal = true;
  private step = 0;

  async testConnection(): Promise<ConnectionReport> {
    return {
      ok: true,
      providerId: this.id,
      isLocal: true,
      baseUrl: "test://local",
      model: "repair-test",
      models: ["repair-test"],
      toolCalling: "supported",
      warnings: ["Test double, not a real model."],
      latencyMs: 0,
    };
  }

  async complete(req: CompletionRequest): Promise<CompletionResponse> {
    this.step++;
    if (this.step === 1) {
      return {
        text: null,
        toolCalls: [
          {
            id: "c1",
            name: "run_command",
            arguments: { command: NODE, args: ["-e", CHECK_SCRIPT] },
          },
        ],
      };
    }
    if (this.step === 2) {
      return {
        text: null,
        toolCalls: [
          {
            id: "c2",
            name: "propose_file_edit",
            arguments: { path: "answer.txt", newContent: "42" },
          },
        ],
      };
    }
    if (this.step === 3) {
      const toolMsg = [...req.messages]
        .reverse()
        .find((m) => m.role === "tool" && m.name === "propose_file_edit");
      const parsed = JSON.parse(toolMsg?.content ?? "{}") as {
        data?: { proposalId?: string };
      };
      return {
        text: null,
        toolCalls: [
          {
            id: "c3",
            name: "apply_file_edit",
            arguments: { proposalId: parsed.data?.proposalId ?? "missing" },
          },
        ],
      };
    }
    if (this.step === 4) {
      return {
        text: null,
        toolCalls: [
          {
            id: "c4",
            name: "run_command",
            arguments: { command: NODE, args: ["-e", CHECK_SCRIPT] },
          },
        ],
      };
    }
    return { text: "Fixed and verified.", toolCalls: [] };
  }
}

describe("bounded repair loop", () => {
  it("fail → edit → re-run → pass: checks summary reports passed with real attempts", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const agent = new Agent(new RepairProvider(), ctx);
      const result = await agent.run("Make the check pass");
      expect(result.stopReason).toBe("final");
      expect(result.checks.status).toBe("passed");
      expect(result.checks.attempts).toBe(2);
      expect(result.checks.lastExitCode).toBe(0);
      await expect(readFile(join(ws.root, "answer.txt"), "utf8")).resolves.toBe("42");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("stops at the repair bound when checks keep failing", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const failing = {
        type: "tool_calls" as const,
        calls: [
          {
            name: "run_command",
            arguments: { command: NODE, args: ["-e", "process.exit(1)"] },
          },
        ],
      };
      const mock = new MockProvider([
        failing,
        failing,
        failing,
        failing,
        failing,
        failing,
        { type: "text", text: "should never be reached" },
      ]);
      const agent = new Agent(mock, ctx);
      const result = await agent.run("Fix the failing check");
      expect(result.stopReason).toBe("repair_limit");
      expect(result.checks.status).toBe("failed");
      // LIMITS.maxRepairAttempts retries are allowed; the next failure stops.
      expect(result.checks.attempts).toBe(LIMITS.maxRepairAttempts + 1);
      expect(result.checks.lastExitCode).toBe(1);
      expect(mock.requests).toHaveLength(LIMITS.maxRepairAttempts + 1);
      expect(result.finalText).toContain("repair bound");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("reports checks as not_run when no command ever ran", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "hi" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const mock = new MockProvider([{ type: "text", text: "Nothing to run." }]);
      const agent = new Agent(mock, ctx);
      const result = await agent.run("Just chat");
      expect(result.stopReason).toBe("final");
      expect(result.checks).toEqual({ status: "not_run", attempts: 0 });
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});
