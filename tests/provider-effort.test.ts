import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { OpenAICompatibleProvider } from "../src/providers/openai-compatible.js";

let server: Server | null = null;
const bodies: Array<Record<string, unknown>> = [];

afterEach(async () => {
  if (server) {
    await new Promise<void>((r) => server?.close(() => r()));
    server = null;
  }
  bodies.length = 0;
});

/** Stub chat-completions endpoint that records every request body. */
async function startCapture(): Promise<string> {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      bodies.push(JSON.parse(body) as Record<string, unknown>);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { role: "assistant", content: "ok" } }],
        }),
      );
    });
  });
  await new Promise<void>((r) => server?.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return `http://127.0.0.1:${port}/v1`;
}

describe("reasoning effort in the provider request body (v1.2)", () => {
  it("omits reasoning_effort entirely when effort is not set (Auto)", async () => {
    const base = await startCapture();
    const provider = new OpenAICompatibleProvider({ baseUrl: base, model: "stub-model" });
    await provider.complete({ messages: [{ role: "user", content: "hi" }] });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toHaveProperty("reasoning_effort");
  });

  it("sends reasoning_effort when an effort is chosen", async () => {
    const base = await startCapture();
    const provider = new OpenAICompatibleProvider({ baseUrl: base, model: "stub-model" });
    await provider.complete({
      messages: [{ role: "user", content: "hi" }],
      effort: "high",
    });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]?.["reasoning_effort"]).toBe("high");
  });
});
