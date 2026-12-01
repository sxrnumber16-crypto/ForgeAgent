import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { MockProvider } from "../src/providers/mock.js";
import { OpenAICompatibleProvider } from "../src/providers/openai-compatible.js";

let server: Server | null = null;

afterEach(async () => {
  if (server) {
    await new Promise<void>((r) => server?.close(() => r()));
    server = null;
  }
});

/** Starts a stub OpenAI-compatible server; handler decides each response. */
async function startStub(
  handler: (url: string, body: string) => { status: number; body: string },
): Promise<string> {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const out = handler(req.url ?? "", body);
      res.writeHead(out.status, { "content-type": "application/json" });
      res.end(out.body);
    });
  });
  await new Promise<void>((r) => server?.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return `http://127.0.0.1:${port}/v1`;
}

describe("OpenAI-compatible adapter (stub server — not a real model)", () => {
  it("testConnection succeeds and lists models; tool calling stays 'unknown'", async () => {
    const base = await startStub((url) =>
      url.endsWith("/models")
        ? { status: 200, body: JSON.stringify({ data: [{ id: "stub-model" }] }) }
        : { status: 404, body: "{}" },
    );
    const provider = new OpenAICompatibleProvider({ baseUrl: base, model: "stub-model" });
    const report = await provider.testConnection();
    expect(report.ok).toBe(true);
    expect(report.isLocal).toBe(true);
    expect(report.models).toContain("stub-model");
    expect(report.toolCalling).toBe("unknown");
  });

  it("complete() parses a tool call from the response", async () => {
    const base = await startStub((url) =>
      url.endsWith("/chat/completions")
        ? {
            status: 200,
            body: JSON.stringify({
              choices: [
                {
                  finish_reason: "tool_calls",
                  message: {
                    content: null,
                    tool_calls: [
                      {
                        id: "c1",
                        function: { name: "read_file", arguments: '{"path":"a.txt"}' },
                      },
                    ],
                  },
                },
              ],
            }),
          }
        : { status: 404, body: "{}" },
    );
    const provider = new OpenAICompatibleProvider({ baseUrl: base, model: "stub-model" });
    const res = await provider.complete({ messages: [{ role: "user", content: "read a.txt" }] });
    expect(res.toolCalls.length).toBe(1);
    expect(res.toolCalls[0]?.name).toBe("read_file");
    expect(res.toolCalls[0]?.arguments).toEqual({ path: "a.txt" });
  });

  it("surfaces an HTTP 500 as a typed PROVIDER_ERROR", async () => {
    const base = await startStub(() => ({ status: 500, body: "internal boom" }));
    const provider = new OpenAICompatibleProvider({ baseUrl: base, model: "stub-model" });
    await expect(
      provider.complete({ messages: [{ role: "user", content: "hi" }] }),
    ).rejects.toMatchObject({
      code: "PROVIDER_ERROR",
    });
  });

  it("surfaces malformed JSON as a typed PROVIDER_ERROR", async () => {
    const base = await startStub(() => ({ status: 200, body: "this is not json" }));
    const provider = new OpenAICompatibleProvider({ baseUrl: base, model: "stub-model" });
    await expect(
      provider.complete({ messages: [{ role: "user", content: "hi" }] }),
    ).rejects.toMatchObject({
      code: "PROVIDER_ERROR",
    });
  });

  it("testConnection reports failure (not success) when nothing is listening", async () => {
    const provider = new OpenAICompatibleProvider({
      baseUrl: "http://127.0.0.1:1/v1",
      model: "anything",
      timeoutMs: 2000,
    });
    const report = await provider.testConnection();
    expect(report.ok).toBe(false);
    expect(report.error).toBeTruthy();
  });

  it("refuses to call complete() without a configured model id", async () => {
    const provider = new OpenAICompatibleProvider({ baseUrl: "http://127.0.0.1:9/v1", model: "" });
    await expect(provider.complete({ messages: [] })).rejects.toMatchObject({
      code: "PROVIDER_ERROR",
    });
  });
});

describe("mock provider", () => {
  it("plays back scripted steps and throws scripted errors", async () => {
    const mock = new MockProvider([
      { type: "text", text: "hello" },
      { type: "error", message: "scripted failure" },
    ]);
    const first = await mock.complete({ messages: [] });
    expect(first.text).toBe("hello");
    await expect(mock.complete({ messages: [] })).rejects.toMatchObject({
      code: "PROVIDER_ERROR",
    });
    const report = await mock.testConnection();
    expect(report.ok).toBe(true);
    expect(report.warnings.join(" ")).toMatch(/MOCK/);
  });
});
