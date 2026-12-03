import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { Agent, buildSystemPrompt } from "../src/agent-core/agent.js";
import { extractMentions, resolveAttachments } from "../src/agent-core/attachments.js";
import {
  compactMessages,
  estimateMessagesTokens,
  shouldCompact,
} from "../src/agent-core/context.js";
import { DesktopCore } from "../src/desktop/handlers.js";
import { QuestionBroker } from "../src/desktop/question-broker.js";
import { MockProvider } from "../src/providers/mock.js";
import { OpenAICompatibleProvider } from "../src/providers/openai-compatible.js";
import type { ForgeConfig } from "../src/shared/config.js";
import { ForgeStore } from "../src/storage/db.js";
import { getTool } from "../src/tools/registry.js";
import { runTool } from "../src/tools/types.js";
import { loadInstructions } from "../src/workspace/instructions.js";
import { Workspace } from "../src/workspace/workspace.js";
import { makeContext, makeTempWorkspace } from "./helpers.js";

function baseConfig(dbPath: string): ForgeConfig {
  return {
    provider: { baseUrl: "http://127.0.0.1:9/v1", model: "stub-model", timeoutMs: 5000 },
    dbPath,
    maxAgentIterations: 4,
  };
}

describe("v1.3 AGENTS.md instructions", () => {
  it("loads global, parent (git-root down) and workspace files in order", async () => {
    const home = await makeTempWorkspace({ ".forgeagent/AGENTS.md": "GLOBAL RULES" });
    const outer = await makeTempWorkspace({
      ".git/HEAD": "ref: refs/heads/main",
      "AGENTS.md": "PARENT RULES",
      "proj/AGENTS.md": "WORKSPACE RULES",
      "proj/src/a.ts": "x",
    });
    try {
      const loaded = await loadInstructions(join(outer.root, "proj"), { homeDir: home.root });
      expect(loaded.files.map((f) => f.source)).toEqual(["global", "parent", "workspace"]);
      const gi = loaded.text.indexOf("GLOBAL RULES");
      const pi = loaded.text.indexOf("PARENT RULES");
      const wi = loaded.text.indexOf("WORKSPACE RULES");
      expect(gi).toBeGreaterThanOrEqual(0);
      expect(pi).toBeGreaterThan(gi);
      expect(wi).toBeGreaterThan(pi);
      expect(loaded.truncated).toBe(false);
    } finally {
      await home.cleanup();
      await outer.cleanup();
    }
  });

  it("falls back to CLAUDE.md only when the root has no AGENTS.md", async () => {
    const ws = await makeTempWorkspace({ "CLAUDE.md": "CLAUDE RULES" });
    const home = await makeTempWorkspace({});
    try {
      const loaded = await loadInstructions(ws.root, { homeDir: home.root });
      expect(loaded.files).toHaveLength(1);
      expect(loaded.files[0]?.source).toBe("fallback");
      expect(loaded.text).toContain("CLAUDE RULES");
    } finally {
      await ws.cleanup();
      await home.cleanup();
    }
    const both = await makeTempWorkspace({ "AGENTS.md": "AGENTS WINS", "CLAUDE.md": "CLAUDE" });
    try {
      const loaded = await loadInstructions(both.root, { homeDir: home.root });
      expect(loaded.text).toContain("AGENTS WINS");
      expect(loaded.text).not.toContain("CLAUDE");
    } finally {
      await both.cleanup();
    }
  });

  it("caps the combined text at the 32 KB budget with a truncation note", async () => {
    const ws = await makeTempWorkspace({ "AGENTS.md": "x".repeat(40_000) });
    const home = await makeTempWorkspace({});
    try {
      const loaded = await loadInstructions(ws.root, { homeDir: home.root });
      expect(loaded.truncated).toBe(true);
      expect(loaded.text).toContain("truncated");
      expect(loaded.text.length).toBeLessThan(33_500);
    } finally {
      await ws.cleanup();
      await home.cleanup();
    }
  });

  it("buildSystemPrompt includes the loaded instructions after the base rules", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root, undefined, {
      instructions: { files: [], text: "Always write tests first.", truncated: false },
    });
    try {
      const prompt = await buildSystemPrompt(ctx);
      expect(prompt).toContain("Project instructions");
      expect(prompt).toContain("Always write tests first.");
      expect(prompt.indexOf("secret files are never readable")).toBeLessThan(
        prompt.indexOf("Always write tests first."),
      );
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("v1.3 context estimation + compaction", () => {
  const bigHistory = (n: number, chars: number) =>
    Array.from({ length: n }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `message ${i} ` + "y".repeat(chars),
    }));

  it("estimates tokens at chars/4 and triggers compaction past 85%", () => {
    const messages = [
      { role: "system" as const, content: "s".repeat(400) },
      ...bigHistory(8, 2000),
    ];
    expect(estimateMessagesTokens(messages.slice(0, 1))).toBe(100);
    expect(shouldCompact(messages, 2048)).toBe(true);
    expect(shouldCompact(messages, 1_000_000)).toBe(false);
    // Too few messages to fold: never compact.
    expect(shouldCompact(messages.slice(0, 4), 100)).toBe(false);
  });

  it("compactMessages replaces older turns with one summary and keeps the last 6 verbatim", async () => {
    const provider = new MockProvider([{ type: "text", text: "SUMMARY OF OLD TURNS" }]);
    const messages = [{ role: "system" as const, content: "sys" }, ...bigHistory(10, 50)];
    const result = await compactMessages(provider, messages);
    expect(result.messages).toHaveLength(1 + 1 + 6);
    expect(result.messages[0]?.content).toBe("sys");
    expect(result.messages[1]?.content).toContain("SUMMARY OF OLD TURNS");
    expect(result.messages[7]?.content).toContain("message 9");
    expect(provider.requests[0]?.tools).toBeUndefined();
  });

  it("agent auto-compacts at run start past 85% and records an audit event", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const provider = new MockProvider([
        { type: "text", text: "AUTO SUMMARY" },
        { type: "text", text: "final answer" },
      ]);
      const agent = new Agent(provider, ctx);
      const result = await agent.run("continue", {
        history: bigHistory(8, 2000),
        contextWindow: 2048,
      });
      expect(result.stopReason).toBe("final");
      expect(result.context.compacted).toBe(true);
      expect(result.context.compactionFailed).toBe(false);
      expect(result.messages.some((m) => m.content.includes("AUTO SUMMARY"))).toBe(true);
      expect(store.listAudit(ctx.sessionId).some((e) => e.summary.includes("compacted"))).toBe(
        true,
      );
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("agent proceeds uncompacted and flags it when summarization fails", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const provider = new MockProvider([
        { type: "error", message: "summarizer down" },
        { type: "text", text: "still answered" },
      ]);
      const agent = new Agent(provider, ctx);
      const result = await agent.run("continue", {
        history: bigHistory(8, 2000),
        contextWindow: 2048,
      });
      expect(result.stopReason).toBe("final");
      expect(result.finalText).toBe("still answered");
      expect(result.context.compacted).toBe(false);
      expect(result.context.compactionFailed).toBe(true);
      expect(
        store.listAudit(ctx.sessionId).some((e) => e.summary.includes("compaction failed")),
      ).toBe(true);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("prefers provider-reported usage for the context meter", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const provider = new MockProvider([{ type: "text", text: "hi" }]);
      const agent = new Agent(provider, ctx);
      const result = await agent.run("hello", { contextWindow: 32768 });
      // MockProvider reports usage = chars/4 of the request.
      expect(result.context.providerTokens).toBeGreaterThan(0);
      expect(result.context.estimatedTokens).toBe(result.context.providerTokens);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("v1.3 @mentions + attachments", () => {
  it("extracts @mentions and inlines existing files into the user message", async () => {
    expect(extractMentions("fix @src/a.ts and @README.md please")).toEqual([
      "src/a.ts",
      "README.md",
    ]);
    const ws = await makeTempWorkspace({ "src/a.ts": "export const A = 1;" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const provider = new MockProvider([{ type: "text", text: "done" }]);
      const agent = new Agent(provider, ctx);
      await agent.run("Review @src/a.ts and @missing-file.ts");
      const userMsg = provider.requests[0]?.messages.find((m) => m.role === "user");
      expect(userMsg?.content).toContain("Attached file: src/a.ts");
      expect(userMsg?.content).toContain("export const A = 1;");
      // A mention of a missing file stays plain text, not an error.
      expect(userMsg?.content).toContain("@missing-file.ts");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("refuses secret files as @mentions and as explicit attachments", async () => {
    const ws = await makeTempWorkspace({ ".env": "TOKEN=nope", "ok.txt": "fine" });
    const workspace = await Workspace.open(ws.root);
    await expect(resolveAttachments(workspace, "read @.env")).rejects.toMatchObject({
      code: "SECRET_FILE",
    });
    await expect(
      resolveAttachments(workspace, "task", [{ kind: "file", path: ".env" }]),
    ).rejects.toMatchObject({ code: "SECRET_FILE" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const provider = new MockProvider([{ type: "text", text: "done" }]);
      const agent = new Agent(provider, ctx);
      await expect(agent.run("Read @.env for me")).rejects.toMatchObject({ code: "SECRET_FILE" });
      expect(provider.requests).toHaveLength(0); // nothing reached the model
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("sends image attachments as image parts and parses provider usage", async () => {
    let payload: Record<string, unknown> | null = null;
    const fetchFn = (async (_url: string, init: { body: string }) => {
      payload = JSON.parse(init.body) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "saw it" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 111, completion_tokens: 5, total_tokens: 116 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;
    const provider = new OpenAICompatibleProvider({
      baseUrl: "http://127.0.0.1:1234/v1",
      model: "vision-model",
      fetchFn,
    });
    const res = await provider.complete({
      messages: [
        {
          role: "user",
          content: "what is this?",
          images: ["data:image/png;base64,AAAA"],
        },
      ],
    });
    expect(res.usage).toEqual({ promptTokens: 111, completionTokens: 5, totalTokens: 116 });
    const messages = payload?.["messages"] as unknown as Array<{ content: unknown }>;
    const content = messages[0]?.content as Array<Record<string, unknown>>;
    expect(content[0]).toEqual({ type: "text", text: "what is this?" });
    expect(content[1]?.["type"]).toBe("image_url");
  });

  it("agent attaches images to the user message", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const provider = new MockProvider([{ type: "text", text: "done" }]);
      const agent = new Agent(provider, ctx);
      await agent.run("look", {
        attachments: [{ kind: "image", name: "shot.png", dataUrl: "data:image/png;base64,AAAA" }],
      });
      const userMsg = provider.requests[0]?.messages.find((m) => m.role === "user");
      expect(userMsg?.images).toEqual(["data:image/png;base64,AAAA"]);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("v1.3 update_plan tool (#14)", () => {
  it("round-trips plan state through the shared PlanStore", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const tool = getTool("update_plan");
      expect(tool).toBeDefined();
      const result = await runTool(tool!, ctx, {
        items: [
          { text: "Step one", status: "done" },
          { text: "Step two", status: "in_progress" },
          { text: "Step three", status: "pending" },
        ],
      });
      expect(result.ok).toBe(true);
      expect(ctx.plan?.list()).toEqual([
        { text: "Step one", status: "done" },
        { text: "Step two", status: "in_progress" },
        { text: "Step three", status: "pending" },
      ]);
      const bad = await runTool(tool!, ctx, { items: [{ text: "x", status: "nope" }] });
      expect(bad.ok).toBe(false);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("agent-driven plan updates land in the session plan store", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const provider = new MockProvider([
        {
          type: "tool_calls",
          calls: [
            {
              name: "update_plan",
              arguments: { items: [{ text: "Only step", status: "in_progress" }] },
            },
          ],
        },
        { type: "text", text: "done" },
      ]);
      const agent = new Agent(provider, ctx);
      const result = await agent.run("plan it");
      expect(result.stopReason).toBe("final");
      expect(ctx.plan?.list()).toEqual([{ text: "Only step", status: "in_progress" }]);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("v1.3 ask_user tool (#15)", () => {
  it("returns the user's answer as the tool result", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root, undefined, {
      askUser: async (req) => {
        expect(req.question).toContain("database");
        return "SQLite";
      },
    });
    try {
      const provider = new MockProvider([
        {
          type: "tool_calls",
          calls: [
            {
              name: "ask_user",
              arguments: { question: "Which database?", options: ["SQLite", "Postgres"] },
            },
          ],
        },
        { type: "text", text: "Using SQLite." },
      ]);
      const agent = new Agent(provider, ctx);
      const result = await agent.run("pick a db");
      expect(result.stopReason).toBe("final");
      const second = provider.requests[1];
      const toolMsg = second?.messages.find((m) => m.role === "tool");
      expect(toolMsg?.content).toContain("SQLite");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("cancelling the question cancels the run (aborted)", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root, undefined, { askUser: async () => null });
    try {
      const provider = new MockProvider([
        { type: "tool_calls", calls: [{ name: "ask_user", arguments: { question: "Q?" } }] },
        { type: "text", text: "should not reach" },
      ]);
      const agent = new Agent(provider, ctx);
      const result = await agent.run("ask me");
      expect(result.stopReason).toBe("aborted");
      expect(provider.requests).toHaveLength(1);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("with no UI attached, ask_user cancels instead of guessing", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const tool = getTool("ask_user");
      const result = await runTool(tool!, ctx, { question: "Q?" });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("ASK_CANCELLED");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("QuestionBroker: no emitter cancels; respond answers; cancelAll cancels", async () => {
    const broker = new QuestionBroker();
    await expect(broker.handler({ question: "q", allowFreeText: true })).resolves.toBeNull();

    const seen: string[] = [];
    const broker2 = new QuestionBroker((req) => seen.push(req.questionId));
    const pending = broker2.handler({ question: "Pick", options: ["a"], allowFreeText: false });
    expect(broker2.pendingCount).toBe(1);
    expect(broker2.respond(seen[0] as string, "a")).toBe(true);
    await expect(pending).resolves.toBe("a");
    expect(broker2.respond("stale", "x")).toBe(false);

    const pending2 = broker2.handler({ question: "Pick2", allowFreeText: true });
    expect(broker2.cancelAll()).toBe(1);
    await expect(pending2).resolves.toBeNull();
  });
});

describe("v1.3 DesktopCore wiring", () => {
  it("workspace open reports loaded instructions; settings expose the context window", async () => {
    const ws = await makeTempWorkspace({ "AGENTS.md": "Be kind to tests." });
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      const info = await core.openWorkspace({ path: ws.root });
      expect(info.instructions).toHaveLength(1);
      expect(info.instructions?.[0]?.source).toBe("workspace");
      expect(core.getSettings().contextWindow).toBe(32768);

      core.setSettings({
        "provider.profiles": JSON.stringify([
          {
            id: "p1",
            name: "Local",
            baseUrl: "http://127.0.0.1:1234/v1",
            models: [{ id: "m1", enabled: true }],
            scannedAt: null,
            contextWindow: 65536,
          },
        ]),
        "provider.activeProfileId": "p1",
      });
      expect(core.getSettings().contextWindow).toBe(65536);
      const bad = () =>
        core.setSettings({
          "provider.profiles": JSON.stringify([
            {
              id: "p2",
              name: "Bad",
              baseUrl: "http://127.0.0.1:1234/v1",
              models: [],
              scannedAt: null,
              contextWindow: 10,
            },
          ]),
        });
      expect(bad).toThrow(/contextWindow/);

      const compact = await core.compactNow();
      expect(compact.compacted).toBe(false);
      expect(compact.message).toContain("Nothing to compact");

      const all = await core.listAllFiles();
      expect(all.files).toContain("AGENTS.md");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("mkdir/writeFile sanity for nested instruction parents", async () => {
    const ws = await makeTempWorkspace({});
    const nested = join(ws.root, "a", "b");
    await mkdir(nested, { recursive: true });
    await writeFile(join(nested, "f.txt"), "x");
    const workspace = await Workspace.open(ws.root);
    const { entries } = await workspace.listFiles(".");
    expect(entries.some((e) => e.path === "a/b/f.txt")).toBe(true);
    await ws.cleanup();
    expect(dirname(nested)).toContain("a");
  });
});
