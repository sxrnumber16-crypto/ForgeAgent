import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Agent } from "../src/agent-core/agent.js";
import { detectDiagnostics } from "../src/agent-core/diagnostics.js";
import { networkApprovalPolicy } from "../src/agent/approval-policy.js";
import { runCli, type CliIo } from "../src/cli/cli.js";
import { DesktopCore } from "../src/desktop/handlers.js";
import { isPlanModeAllowed } from "../src/policy/policy.js";
import { denyAllApprovals } from "../src/policy/policy.js";
import { MockProvider } from "../src/providers/mock.js";
import type {
  CompletionRequest,
  CompletionResponse,
  ConnectionReport,
  ModelProvider,
} from "../src/providers/types.js";
import type { ForgeConfig } from "../src/shared/config.js";
import { ForgeStore } from "../src/storage/db.js";
import { ALL_TOOLS, getTool } from "../src/tools/registry.js";
import { runTool } from "../src/tools/types.js";
import { htmlToText, parseDdgResults } from "../src/tools/web.js";
import { Workspace } from "../src/workspace/workspace.js";
import { makeContext, makeTempWorkspace } from "./helpers.js";

describe("v1.4 tool registry", () => {
  it("registers exactly 19 tools including #16–#18 (task #19 added in v1.5)", () => {
    expect(ALL_TOOLS).toHaveLength(19);
    expect(getTool("project_diagnostics")).toBeDefined();
    expect(getTool("web_fetch")).toBeDefined();
    expect(getTool("web_search")).toBeDefined();
    expect(getTool("task")).toBeDefined();
  });

  it("plan-mode allowlist covers exactly the read-only set", () => {
    for (const name of [
      "list_files",
      "read_file",
      "search_files",
      "read_project_manifest",
      "project_diagnostics",
      "web_fetch",
      "web_search",
      "load_skill",
      "update_plan",
      "ask_user",
    ]) {
      expect(isPlanModeAllowed(name)).toBe(true);
    }
    for (const name of [
      "apply_file_edit",
      "propose_file_edit",
      "run_command",
      "create_checkpoint",
      "request_user_approval",
      "task", // v1.5: subagents are not read-only — refused in Plan mode
    ]) {
      expect(isPlanModeAllowed(name)).toBe(false);
    }
  });

  it("network category asks under both smart and strict policy", () => {
    expect(networkApprovalPolicy({ strict: false }).needsApproval).toBe(true);
    expect(networkApprovalPolicy({ strict: true }).needsApproval).toBe(true);
  });
});

describe("diagnostics detection matrix", () => {
  it("prefers the package.json typecheck script", async () => {
    const ws = await makeTempWorkspace({
      "package.json": JSON.stringify({
        scripts: { typecheck: "tsc --noEmit", lint: "eslint .", test: "vitest" },
        devDependencies: { typescript: "^5" },
      }),
      "tsconfig.json": "{}",
    });
    try {
      const d = await detectDiagnostics(await Workspace.open(ws.root));
      expect(d.check?.label).toBe("npm run typecheck");
      expect(d.check?.source).toBe("package.json script");
      expect(d.scripts).toEqual({ typecheck: true, lint: true, test: true });
    } finally {
      await ws.cleanup();
    }
  });

  it("falls back to tsc --noEmit with tsconfig + typescript dependency", async () => {
    const ws = await makeTempWorkspace({
      "package.json": JSON.stringify({ devDependencies: { typescript: "^5" } }),
      "tsconfig.json": "{}",
    });
    try {
      const d = await detectDiagnostics(await Workspace.open(ws.root));
      expect(d.check?.label).toBe("npx tsc --noEmit");
      expect(d.scripts.typecheck).toBe(false);
    } finally {
      await ws.cleanup();
    }
  });

  it("uses the lint script when no typecheck path exists", async () => {
    const ws = await makeTempWorkspace({
      "package.json": JSON.stringify({ scripts: { lint: "eslint ." } }),
    });
    try {
      const d = await detectDiagnostics(await Workspace.open(ws.root));
      expect(d.check?.label).toBe("npm run lint");
    } finally {
      await ws.cleanup();
    }
  });

  it("uses eslint when only a config file exists", async () => {
    const ws = await makeTempWorkspace({
      "package.json": JSON.stringify({ name: "x" }),
      "eslint.config.js": "export default [];",
    });
    try {
      const d = await detectDiagnostics(await Workspace.open(ws.root));
      expect(d.check?.label).toBe("npx eslint .");
      expect(d.hasEslint).toBe(true);
    } finally {
      await ws.cleanup();
    }
  });

  it("reports no check honestly for an empty workspace", async () => {
    const ws = await makeTempWorkspace({ "readme.txt": "hi" });
    try {
      const d = await detectDiagnostics(await Workspace.open(ws.root));
      expect(d.check).toBeNull();
      expect(d.scripts).toEqual({ typecheck: false, lint: false, test: false });
    } finally {
      await ws.cleanup();
    }
  });
});

const CHECK_JS = [
  "const fs = require('node:fs');",
  "let ok = false;",
  "try { ok = fs.readFileSync('answer.txt', 'utf8') === '42'; } catch {}",
  "if (!ok) { console.error('error TS2304: answer is not 42'); process.exit(1); }",
  "console.log('diagnostics clean');",
].join("\n");

function diagWorkspace(answer?: string) {
  return makeTempWorkspace({
    "package.json": JSON.stringify({
      name: "diag-test",
      scripts: { typecheck: "node check.js" },
    }),
    "check.js": CHECK_JS,
    ...(answer !== undefined ? { "answer.txt": answer } : {}),
  });
}

describe("project_diagnostics tool", () => {
  it("runs the detected check and reports clean", async () => {
    const ws = await diagWorkspace("42");
    const { ctx, store } = await makeContext(ws.root);
    try {
      const tool = getTool("project_diagnostics");
      if (!tool) throw new Error("tool missing");
      const result = await runTool(tool, ctx, {});
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const data = result.data as { detected: boolean; status: string; errorCount: number };
      expect(data.detected).toBe(true);
      expect(data.status).toBe("clean");
      expect(data.errorCount).toBe(0);
      expect(ctx.diagnostics?.status).toBe("clean");
    } finally {
      store.close();
      await ws.cleanup();
    }
  }, 30000);

  it("reports errors with a count when the check fails", async () => {
    const ws = await diagWorkspace("nope");
    const { ctx, store } = await makeContext(ws.root);
    try {
      const tool = getTool("project_diagnostics");
      if (!tool) throw new Error("tool missing");
      const result = await runTool(tool, ctx, {});
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const data = result.data as {
        status: string;
        errorCount: number;
        outputTail?: string;
      };
      expect(data.status).toBe("errors");
      expect(data.errorCount).toBeGreaterThanOrEqual(1);
      expect(data.outputTail).toContain("error TS2304");
    } finally {
      store.close();
      await ws.cleanup();
    }
  }, 30000);

  it("reports no_check and runs nothing when nothing is detected", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "hi" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const tool = getTool("project_diagnostics");
      if (!tool) throw new Error("tool missing");
      const result = await runTool(tool, ctx, {});
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const data = result.data as { detected: boolean; status: string };
      expect(data.detected).toBe(false);
      expect(data.status).toBe("no_check");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

/** Provider that proposes + applies an edit to answer.txt, then finishes. */
class EditProvider implements ModelProvider {
  readonly id = "edit-test";
  readonly isLocal = true;
  private step = 0;
  constructor(private readonly content: string) {}

  async testConnection(): Promise<ConnectionReport> {
    return {
      ok: true,
      providerId: this.id,
      isLocal: true,
      baseUrl: "test://local",
      model: "edit-test",
      toolCalling: "supported",
      warnings: [],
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
            id: "e1",
            name: "propose_file_edit",
            arguments: { path: "answer.txt", newContent: this.content },
          },
        ],
      };
    }
    if (this.step === 2) {
      const toolMsg = [...req.messages]
        .reverse()
        .find((m) => m.role === "tool" && m.name === "propose_file_edit");
      const parsed = JSON.parse(toolMsg?.content ?? "{}") as { data?: { proposalId?: string } };
      return {
        text: null,
        toolCalls: [
          { id: "e2", name: "apply_file_edit", arguments: { proposalId: parsed.data?.proposalId } },
        ],
      };
    }
    return { text: "Edit applied.", toolCalls: [] };
  }
}

describe("post-edit diagnostics repair integration", () => {
  it("a clean post-edit check is fed back and marks checks passed", async () => {
    const ws = await diagWorkspace();
    const { ctx, store } = await makeContext(ws.root);
    try {
      const agent = new Agent(new EditProvider("42"), ctx);
      const result = await agent.run("Write the answer");
      expect(result.stopReason).toBe("final");
      expect(result.diagnostics?.status).toBe("clean");
      expect(result.checks.status).toBe("passed");
      expect(result.checks.attempts).toBe(1);
      const note = result.messages.find(
        (m) => m.role === "user" && m.content.includes("Automatic project diagnostics"),
      );
      expect(note?.content).toContain("passed");
      await expect(readFile(join(ws.root, "answer.txt"), "utf8")).resolves.toBe("42");
    } finally {
      store.close();
      await ws.cleanup();
    }
  }, 30000);

  it("a failing post-edit check feeds errors into the loop and marks checks failed", async () => {
    const ws = await diagWorkspace();
    const { ctx, store } = await makeContext(ws.root);
    try {
      const agent = new Agent(new EditProvider("wrong"), ctx);
      const result = await agent.run("Write the answer");
      expect(result.diagnostics?.status).toBe("errors");
      expect(result.diagnostics?.errorCount).toBeGreaterThanOrEqual(1);
      expect(result.checks.status).toBe("failed");
      const note = result.messages.find(
        (m) => m.role === "user" && m.content.includes("Automatic project diagnostics"),
      );
      expect(note?.content).toContain("FAILED");
      expect(note?.content).toContain("error TS2304");
    } finally {
      store.close();
      await ws.cleanup();
    }
  }, 30000);
});

// ---- web tools against a local stub server -------------------------------

const PAGE_HTML = `<!doctype html><html><head><title>Docs</title><style>body{color:red}</style></head>
<body><h1>Real Heading</h1><script>console.log("secret script")</script>
<p>First paragraph with <b>bold</b> text &amp; entities.</p></body></html>`;

const DDG_HTML = `<html><body>
<div class="result">
  <h2 class="result__title"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdocs&amp;rut=abc">Example Docs</a></h2>
  <a class="result__snippet" href="//duckduckgo.com/l/?uddg=x">The <b>example</b> documentation page.</a>
</div>
<div class="result">
  <h2 class="result__title"><a class="result__a" href="https://other.dev/guide">Other Guide</a></h2>
  <a class="result__snippet" href="https://other.dev/guide">A guide.</a>
</div>
</body></html>`;

let server: Server | null = null;
let serverHits = 0;

async function startStub(): Promise<string> {
  serverHits = 0;
  server = createServer((req, res) => {
    serverHits++;
    const path = (req.url ?? "").split("?")[0];
    if (path === "/page") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(PAGE_HTML);
    } else if (path === "/big") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("a".repeat(600 * 1024));
    } else if (path === "/ddg") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(DDG_HTML);
    } else if (path === "/blocked") {
      res.writeHead(403, { "content-type": "text/plain" });
      res.end("blocked");
    } else {
      res.writeHead(404);
      res.end("nope");
    }
  });
  await new Promise<void>((r) => server?.listen(0, "127.0.0.1", r));
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

afterEach(async () => {
  if (server) {
    const s = server;
    server = null;
    await new Promise<void>((r) => s.close(() => r()));
  }
  delete process.env["FORGEAGENT_SEARCH_URL"];
});

describe("web tools (local stub server)", () => {
  it("htmlToText strips scripts/styles and decodes entities", () => {
    const text = htmlToText(PAGE_HTML);
    expect(text).toContain("Real Heading");
    expect(text).toContain("bold");
    expect(text).toContain("& entities");
    expect(text).not.toContain("secret script");
    expect(text).not.toContain("color:red");
  });

  it("parseDdgResults unwraps redirect hrefs and pairs snippets", () => {
    const results = parseDdgResults(DDG_HTML);
    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({
      title: "Example Docs",
      url: "https://example.com/docs",
      snippet: "The example documentation page.",
    });
    expect(results[1]?.url).toBe("https://other.dev/guide");
  });

  it("web_fetch returns readable text from the stub server", async () => {
    const base = await startStub();
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const tool = getTool("web_fetch");
      if (!tool) throw new Error("tool missing");
      const result = await runTool(tool, ctx, { url: `${base}/page` });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const data = result.data as { status: number; text: string };
      expect(data.status).toBe(200);
      expect(data.text).toContain("Real Heading");
      expect(data.text).not.toContain("secret script");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("web_fetch caps the body at 512 KB", async () => {
    const base = await startStub();
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const tool = getTool("web_fetch");
      if (!tool) throw new Error("tool missing");
      const result = await runTool(tool, ctx, { url: `${base}/big` });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const data = result.data as { text: string; truncated: boolean; bytes: number };
      expect(data.truncated).toBe(true);
      expect(data.text.length).toBeLessThanOrEqual(512 * 1024);
      expect(data.bytes).toBeGreaterThan(512 * 1024);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("web_fetch asks first: a denial fetches nothing", async () => {
    const base = await startStub();
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root, denyAllApprovals);
    try {
      const tool = getTool("web_fetch");
      if (!tool) throw new Error("tool missing");
      const result = await runTool(tool, ctx, { url: `${base}/page` });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.code).toBe("APPROVAL_DENIED");
      expect(serverHits).toBe(0);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("web_fetch refuses non-http URLs as invalid input", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const tool = getTool("web_fetch");
      if (!tool) throw new Error("tool missing");
      const result = await runTool(tool, ctx, { url: "file:///etc/passwd" });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.code).toBe("INVALID_INPUT");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("web_search parses the stubbed DuckDuckGo page", async () => {
    const base = await startStub();
    process.env["FORGEAGENT_SEARCH_URL"] = `${base}/ddg`;
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const tool = getTool("web_search");
      if (!tool) throw new Error("tool missing");
      const result = await runTool(tool, ctx, { query: "example docs" });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const data = result.data as { results: Array<{ title: string; url: string }> };
      expect(data.results).toHaveLength(2);
      expect(data.results[0]?.url).toBe("https://example.com/docs");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("web_search returns a typed NETWORK_ERROR when the endpoint blocks", async () => {
    const base = await startStub();
    process.env["FORGEAGENT_SEARCH_URL"] = `${base}/blocked`;
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const tool = getTool("web_search");
      if (!tool) throw new Error("tool missing");
      const result = await runTool(tool, ctx, { query: "anything" });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.code).toBe("NETWORK_ERROR");
      expect(result.error.message).toContain("403");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

// ---- plan mode ------------------------------------------------------------

describe("plan mode enforcement", () => {
  it("refuses write/execute tools with PLAN_MODE and offers only read-only tools", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "hello" });
    const { ctx, store } = await makeContext(ws.root);
    ctx.mode = "plan";
    try {
      const mock = new MockProvider([
        {
          type: "tool_calls",
          calls: [{ name: "apply_file_edit", arguments: { proposalId: "x" } }],
        },
        {
          type: "tool_calls",
          calls: [{ name: "run_command", arguments: { command: "node", args: ["-e", "1"] } }],
        },
        { type: "tool_calls", calls: [{ name: "list_files", arguments: {} }] },
        { type: "text", text: "Plan: 1. Read a.txt. 2. Change it in Build mode." },
      ]);
      const agent = new Agent(mock, ctx);
      const result = await agent.run("Plan a change", { mode: "plan" });
      expect(result.mode).toBe("plan");
      expect(result.stopReason).toBe("final");
      expect(result.toolCalls).toEqual([
        { name: "apply_file_edit", ok: false },
        { name: "run_command", ok: false },
        { name: "list_files", ok: true },
      ]);
      const refused = result.messages.find(
        (m) => m.role === "tool" && m.name === "apply_file_edit",
      );
      expect(refused?.content).toContain("PLAN_MODE");
      // The offered tool set is the read-only one.
      const offered = (mock.requests[0]?.tools ?? []).map((t) => t.name);
      expect(offered).not.toContain("apply_file_edit");
      expect(offered).not.toContain("run_command");
      expect(offered).not.toContain("create_checkpoint");
      expect(offered).toContain("project_diagnostics");
      expect(offered).toContain("web_fetch");
      expect(offered).toContain("read_file");
      // The refusal was audited.
      const audit = store.listAudit(ctx.sessionId);
      expect(audit.some((e) => e.summary.includes("PLAN_MODE"))).toBe(true);
      // Nothing was written.
      await expect(readFile(join(ws.root, "a.txt"), "utf8")).resolves.toBe("hello");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

// ---- session message persistence + resume ---------------------------------

describe("session message persistence", () => {
  it("round-trips messages, drops system, and honours clearHistory", () => {
    const store = new ForgeStore(":memory:");
    try {
      const id = store.createSession("/tmp/ws", "test");
      expect(store.hasSessionMessages(id)).toBe(false);
      expect(store.loadSessionMessages(id)).toBeNull();
      const stored = store.saveSessionMessages(id, [
        { role: "system", content: "sys" },
        { role: "user", content: "hello" },
        { role: "assistant", content: "hi there" },
        { role: "tool", content: "{}", toolCallId: "c1", name: "list_files" },
      ]);
      expect(stored).toBe(3);
      expect(store.hasSessionMessages(id)).toBe(true);
      const loaded = store.loadSessionMessages(id);
      expect(loaded?.map((m) => m.role)).toEqual(["user", "assistant", "tool"]);
      expect(loaded?.[0]?.content).toBe("hello");
      store.clearHistory();
      expect(store.hasSessionMessages(id)).toBe(false);
      expect(store.loadSessionMessages(id)).toBeNull();
    } finally {
      store.close();
    }
  });

  it("caps per-message content and total count", () => {
    const store = new ForgeStore(":memory:");
    try {
      const id = store.createSession("/tmp/ws", "test");
      const many = Array.from({ length: 600 }, (_, i) => ({
        role: "user" as const,
        content: `m${i} ` + "x".repeat(40_000),
      }));
      const stored = store.saveSessionMessages(id, many);
      expect(stored).toBe(500);
      const loaded = store.loadSessionMessages(id);
      expect(loaded).toHaveLength(500);
      expect(loaded?.[0]?.content.length).toBe(32_000);
      expect(loaded?.[0]?.content.startsWith("m100")).toBe(true);
    } finally {
      store.close();
    }
  });
});

function desktopConfig(dbPath: string): ForgeConfig {
  return {
    provider: { baseUrl: "http://127.0.0.1:9/v1", model: "stub-model", timeoutMs: 1000 },
    dbPath,
    maxAgentIterations: 4,
  };
}

describe("desktop session resume", () => {
  it("resume restores messages + persisted mode; pre-v1.4 sessions are audit-only", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "hi" });
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: desktopConfig(":memory:") });
      // A v1.4 session with a stored conversation.
      const withMsgs = store.createSession(ws.root, "desktop");
      store.saveSessionMessages(withMsgs, [
        { role: "user", content: "first task" },
        { role: "assistant", content: "done" },
      ]);
      const resumed = await core.resumeSession({ id: withMsgs });
      expect(resumed.hasMessages).toBe(true);
      expect(resumed.messages).toEqual([
        { role: "user", content: "first task" },
        { role: "assistant", content: "done" },
      ]);
      expect(resumed.workspace.root).toBe(ws.root);
      expect(resumed.mode).toBe("build");

      // Mode persists per session across a fresh core instance.
      core.setMode({ mode: "plan" });
      const core2 = new DesktopCore({ store, baseConfig: desktopConfig(":memory:") });
      const resumed2 = await core2.resumeSession({ id: withMsgs });
      expect(resumed2.mode).toBe("plan");

      // A session with no stored messages: honest audit-only resume.
      const legacy = store.createSession(ws.root, "desktop");
      const resumedLegacy = await core2.resumeSession({ id: legacy });
      expect(resumedLegacy.hasMessages).toBe(false);
      expect(resumedLegacy.messages).toEqual([]);

      // listSessions surfaces which sessions are resumable-with-history.
      const listed = core2.listSessions();
      expect(listed.find((s) => s.id === withMsgs)?.hasMessages).toBe(true);
      expect(listed.find((s) => s.id === legacy)?.hasMessages).toBe(false);

      await expect(core2.resumeSession({ id: "no-such-id" })).rejects.toThrowError(
        /No stored session/,
      );
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("CLI ask --resume and --plan", () => {
  function captureIo(): { io: CliIo; out: string[]; err: string[] } {
    const out: string[] = [];
    const err: string[] = [];
    return {
      io: { out: (s) => out.push(s), err: (s) => err.push(s), isTty: false },
      out,
      err,
    };
  }

  it("saves messages on ask and reloads them with --resume", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "hi" });
    const db = join(ws.root, "audit.sqlite");
    try {
      const first = captureIo();
      const code1 = await runCli(
        ["ask", ws.root, "list the files", "--mock", "--db", db],
        first.io,
      );
      expect(code1).toBe(0);
      const m = /session=([0-9a-f-]{36})/.exec(first.err.join("\n"));
      expect(m).not.toBeNull();
      const sessionId = m?.[1] as string;

      const second = captureIo();
      const code2 = await runCli(
        ["ask", ws.root, "and again", "--mock", "--resume", sessionId, "--db", db],
        second.io,
      );
      expect(code2).toBe(0);
      expect(second.err.join("\n")).toContain("stored message(s) loaded");

      const third = captureIo();
      const code3 = await runCli(
        [
          "ask",
          ws.root,
          "nope",
          "--mock",
          "--resume",
          "00000000-0000-0000-0000-000000000000",
          "--db",
          db,
        ],
        third.io,
      );
      expect(code3).toBe(1);
      expect(third.err.join("\n")).toContain("NOT_FOUND");
    } finally {
      await ws.cleanup();
    }
  });

  it("--plan runs read-only and still completes with the mock provider", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "hi" });
    const db = join(ws.root, "audit.sqlite");
    try {
      const run = captureIo();
      const code = await runCli(
        ["ask", ws.root, "plan something", "--mock", "--plan", "--db", db],
        run.io,
      );
      expect(code).toBe(0);
      expect(run.err.join("\n")).toContain("mode=plan");
    } finally {
      await ws.cleanup();
    }
  });
});
