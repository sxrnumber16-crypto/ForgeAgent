import { describe, expect, it } from "vitest";
import { Agent } from "../src/agent-core/agent.js";
import { MockProvider } from "../src/providers/mock.js";
import type {
  CompletionRequest,
  CompletionResponse,
  ConnectionReport,
  ModelProvider,
} from "../src/providers/types.js";
import { makeContext, makeTempWorkspace } from "./helpers.js";

describe("agent loop with the mock provider", () => {
  it("runs a real tool call and returns the model's final answer", async () => {
    const ws = await makeTempWorkspace({ "hello.txt": "workspace says hi" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const mock = new MockProvider([
        { type: "tool_calls", calls: [{ name: "read_file", arguments: { path: "hello.txt" } }] },
        { type: "text", text: "The file says hi." },
      ]);
      const agent = new Agent(mock, ctx);
      const result = await agent.run("Read hello.txt and summarise it");
      expect(result.stopReason).toBe("final");
      expect(result.finalText).toBe("The file says hi.");
      expect(result.toolCalls).toEqual([{ name: "read_file", ok: true }]);
      // The tool result fed back to the model must contain the real content.
      const secondRequest = mock.requests[1];
      const toolMessage = secondRequest?.messages.find((m) => m.role === "tool");
      expect(toolMessage?.content).toContain("workspace says hi");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("handles a malformed tool call without executing anything", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "data" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const mock = new MockProvider([
        // read_file with a missing path: schema validation must reject it.
        { type: "tool_calls", calls: [{ name: "read_file", arguments: {} }] },
        { type: "text", text: "Recovered from the bad call." },
      ]);
      const agent = new Agent(mock, ctx);
      const result = await agent.run("Do something");
      expect(result.stopReason).toBe("final");
      expect(result.toolCalls).toEqual([{ name: "read_file", ok: false }]);
      const secondRequest = mock.requests[1];
      const toolMessage = secondRequest?.messages.find((m) => m.role === "tool");
      expect(toolMessage?.content).toContain("INVALID_INPUT");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("stops at the iteration cap when the model never finishes", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "data" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const alwaysTool: ModelProvider = {
        id: "always-tool",
        isLocal: true,
        async testConnection(): Promise<ConnectionReport> {
          return {
            ok: true,
            providerId: "always-tool",
            isLocal: true,
            baseUrl: "mock://local",
            model: "m",
            toolCalling: "supported",
            warnings: [],
            latencyMs: 0,
          };
        },
        async complete(_req: CompletionRequest): Promise<CompletionResponse> {
          return {
            text: null,
            toolCalls: [{ id: "c", name: "list_files", arguments: {} }],
          };
        },
      };
      const agent = new Agent(alwaysTool, ctx);
      const result = await agent.run("Loop forever", { maxIterations: 3 });
      expect(result.stopReason).toBe("max_iterations");
      expect(result.iterations).toBe(3);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("reports a provider error instead of pretending to work", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "data" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const mock = new MockProvider([{ type: "error", message: "endpoint exploded" }]);
      const agent = new Agent(mock, ctx);
      const result = await agent.run("Anything");
      expect(result.stopReason).toBe("provider_error");
      expect(result.finalText).toContain("endpoint exploded");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});
