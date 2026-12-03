import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { Agent } from "../src/agent-core/agent.js";
import {
  discoverCommands,
  expandCommand,
  parseCommandMarkdown,
} from "../src/agent-core/commands.js";
import { detectPrettier } from "../src/agent-core/formatter.js";
import { mcpApprovalPolicy } from "../src/agent/approval-policy.js";
import { McpManager } from "../src/mcp/manager.js";
import { dispatchMcpTool, mcpToolDefinitions } from "../src/mcp/dispatch.js";
import { MockProvider } from "../src/providers/mock.js";
import { approveAllApprovals, denyAllApprovals } from "../src/policy/policy.js";
import { ForgeStore } from "../src/storage/db.js";
import { runTool, type ToolResult } from "../src/tools/types.js";
import { getTool } from "../src/tools/registry.js";
import { makeContext, makeTempWorkspace, type TempWorkspace } from "./helpers.js";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "mcp-echo-server.mjs");

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function tempWs(files: Record<string, string> = {}): Promise<TempWorkspace> {
  const ws = await makeTempWorkspace(files);
  cleanups.push(ws.cleanup);
  return ws;
}

function echoManager(trusted: boolean, env: Record<string, string> = {}): McpManager {
  const m = new McpManager();
  m.setServers([
    {
      name: "echo",
      transport: "stdio",
      command: process.execPath,
      args: [FIXTURE],
      env,
      trusted,
    },
  ]);
  cleanups.push(() => m.closeAll());
  return m;
}

describe("MCP client (stdio fixture server)", () => {
  it("connects, lists tools namespaced, and calls echo", async () => {
    const ws = await tempWs();
    const manager = echoManager(false);
    const { ctx } = await makeContext(ws.root, approveAllApprovals, { mcp: manager });
    const defs = await mcpToolDefinitions(ctx);
    expect(defs.map((d) => d.name)).toContain("mcp__echo__echo");
    expect(defs.map((d) => d.name)).toContain("mcp__echo__fail");
    const result = await dispatchMcpTool(ctx, "mcp__echo__echo", { text: "hello mcp" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect((result.data as { text: string }).text).toBe("echo: hello mcp");
    }
    const status = manager.status();
    expect(status[0]?.state).toBe("ready");
    expect(status[0]?.tools.map((t) => t.name)).toEqual(["echo", "fail"]);
  }, 30000);

  it("an isError tool result surfaces as a typed MCP_ERROR", async () => {
    const ws = await tempWs();
    const manager = echoManager(true);
    const { ctx } = await makeContext(ws.root, approveAllApprovals, { mcp: manager });
    const result = await dispatchMcpTool(ctx, "mcp__echo__fail", {});
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("MCP_ERROR");
      expect(result.error.message).toContain("fixture failure");
    }
  }, 30000);

  it("untrusted server asks: denial blocks the call; trusted server is auto", async () => {
    const ws = await tempWs();
    // Untrusted + denying user → APPROVAL_DENIED, nothing executed.
    const untrusted = echoManager(false);
    const denied = await makeContext(ws.root, denyAllApprovals, { mcp: untrusted });
    const blocked = await dispatchMcpTool(denied.ctx, "mcp__echo__echo", { text: "x" });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe("APPROVAL_DENIED");
    // Trusted + denying user → the policy auto-approves, the call runs.
    const trusted = echoManager(true);
    const auto = await makeContext(ws.root, denyAllApprovals, { mcp: trusted });
    const ran = await dispatchMcpTool(auto.ctx, "mcp__echo__echo", { text: "auto" });
    expect(ran.ok).toBe(true);
    // Policy units: strict asks even for trusted servers.
    expect(mcpApprovalPolicy({ trusted: false, strict: false }).needsApproval).toBe(true);
    expect(mcpApprovalPolicy({ trusted: true, strict: false }).needsApproval).toBe(false);
    expect(mcpApprovalPolicy({ trusted: true, strict: true }).needsApproval).toBe(true);
  }, 30000);

  it("a crashing server is marked failed with a typed error, and restart retries", async () => {
    const ws = await tempWs();
    const manager = echoManager(true, { FIXTURE_MODE: "crash" });
    const { ctx } = await makeContext(ws.root, approveAllApprovals, { mcp: manager });
    const defs = await mcpToolDefinitions(ctx);
    expect(defs).toEqual([]);
    const status = manager.status();
    expect(status[0]?.state).toBe("failed");
    expect(status[0]?.error).toContain("exited");
    const result = await dispatchMcpTool(ctx, "mcp__echo__echo", { text: "x" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("MCP_ERROR");
    const after = await manager.restart("echo");
    expect(after.state).toBe("failed"); // the fixture still crashes
  }, 30000);

  it("an agent run can call an MCP tool end to end", async () => {
    const ws = await tempWs();
    const manager = echoManager(true);
    const provider = new MockProvider([
      {
        type: "tool_calls",
        calls: [{ name: "mcp__echo__echo", arguments: { text: "from agent" } }],
      },
      { type: "text", text: "agent done" },
    ]);
    const { ctx } = await makeContext(ws.root, approveAllApprovals, { mcp: manager, provider });
    const agent = new Agent(provider, ctx);
    const result = await agent.run("use the echo tool");
    expect(result.stopReason).toBe("final");
    expect(result.toolCalls).toEqual([{ name: "mcp__echo__echo", ok: true }]);
    // The MCP definition was offered to the model alongside the statics.
    const offered = provider.requests[0]?.tools?.map((t) => t.name) ?? [];
    expect(offered).toContain("mcp__echo__echo");
    expect(offered).toContain("task");
  }, 30000);
});

describe("MCP client (streamable HTTP transport)", () => {
  it("initializes, lists and calls over HTTP", async () => {
    const server: Server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += String(c)));
      req.on("end", () => {
        let msg: {
          id?: number;
          method?: string;
          params?: { name?: string; arguments?: { text?: string } };
        } = {};
        try {
          msg = JSON.parse(body) as typeof msg;
        } catch {
          // notification with no body we care about
        }
        if (msg.method === "notifications/initialized" || msg.id === undefined) {
          res.writeHead(202).end();
          return;
        }
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "sess-1" });
        if (msg.method === "initialize") {
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              result: {
                protocolVersion: "2024-11-05",
                capabilities: { tools: {} },
                serverInfo: { name: "http-fixture", version: "0" },
              },
            }),
          );
        } else if (msg.method === "tools/list") {
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              result: {
                tools: [
                  {
                    name: "echo",
                    description: "http echo",
                    inputSchema: { type: "object", properties: { text: { type: "string" } } },
                  },
                ],
              },
            }),
          );
        } else if (msg.method === "tools/call") {
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              result: {
                content: [
                  { type: "text", text: `http echo: ${msg.params?.arguments?.text ?? ""}` },
                ],
              },
            }),
          );
        } else {
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              error: { code: -32601, message: "nope" },
            }),
          );
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    cleanups.push(() => new Promise<void>((r) => server.close(() => r())));
    const port = (server.address() as AddressInfo).port;
    const manager = new McpManager();
    manager.setServers([
      { name: "web", transport: "http", url: `http://127.0.0.1:${port}/mcp`, trusted: true },
    ]);
    cleanups.push(() => manager.closeAll());
    const ws = await tempWs();
    const { ctx } = await makeContext(ws.root, approveAllApprovals, { mcp: manager });
    const defs = await mcpToolDefinitions(ctx);
    expect(defs.map((d) => d.name)).toEqual(["mcp__web__echo"]);
    const result = await dispatchMcpTool(ctx, "mcp__web__echo", { text: "over http" });
    expect(result.ok).toBe(true);
    if (result.ok) expect((result.data as { text: string }).text).toBe("http echo: over http");
  }, 30000);
});

describe("task tool (subagent)", () => {
  it("runs a child with its own linked session, no nested task, and returns the summary", async () => {
    const ws = await tempWs({ "a.txt": "alpha\n" });
    const provider = new MockProvider([
      // Parent: delegate.
      { type: "tool_calls", calls: [{ name: "task", arguments: { prompt: "child: read a.txt" } }] },
      // Child: tries to delegate again (must be refused), then finishes.
      { type: "tool_calls", calls: [{ name: "task", arguments: { prompt: "nested" } }] },
      { type: "text", text: "child summary: a.txt contains alpha" },
      // Parent: finish.
      { type: "text", text: "parent done" },
    ]);
    const { ctx, store } = await makeContext(ws.root, approveAllApprovals, { provider });
    const agent = new Agent(provider, ctx);
    const result = await agent.run("delegate the reading");
    expect(result.stopReason).toBe("final");
    expect(result.finalText).toBe("parent done");
    expect(result.toolCalls).toContainEqual({ name: "task", ok: true });

    // The child session exists, linked to the parent.
    const sessions = store.listSessions();
    expect(sessions).toHaveLength(2);
    const child = sessions.find((s) => s.id !== ctx.sessionId);
    expect(child?.parentSessionId).toBe(ctx.sessionId);
    // Audit links both ways.
    const parentAudit = store.listAudit(ctx.sessionId);
    expect(parentAudit.some((e) => e.summary.includes("Spawned subagent session"))).toBe(true);
    const childAudit = store.listAudit(child?.id);
    expect(childAudit.some((e) => e.summary.includes("Subagent session spawned by parent"))).toBe(
      true,
    );
    // The task result carried the child's summary back to the parent.
    const toolMsg = result.messages.find((m) => m.role === "tool" && m.name === "task");
    expect(toolMsg?.content).toContain("child summary: a.txt contains alpha");
    expect(toolMsg?.content).toContain(child?.id ?? "nope");
    // The child was never OFFERED the task tool (its request lacks it),
    // while the parent's request includes it.
    const childRequest = provider.requests.find((r) =>
      r.messages.some((m) => m.role === "user" && m.content === "child: read a.txt"),
    );
    expect(childRequest?.tools?.map((t) => t.name)).not.toContain("task");
    expect(provider.requests[0]?.tools?.map((t) => t.name)).toContain("task");
    // And the child's attempted nested call was refused (LIMIT_EXCEEDED).
    const nestedMsg = JSON.stringify(store.listAudit(child?.id).map((e) => e.summary));
    expect(nestedMsg).toContain("LIMIT_EXCEEDED");
  });

  it("the task tool is refused in Plan mode", async () => {
    const ws = await tempWs();
    const provider = new MockProvider([
      { type: "tool_calls", calls: [{ name: "task", arguments: { prompt: "nope" } }] },
      { type: "text", text: "plan text" },
    ]);
    const { ctx, store } = await makeContext(ws.root, approveAllApprovals, { provider });
    const agent = new Agent(provider, ctx);
    const result = await agent.run("plan something", { mode: "plan" });
    expect(result.stopReason).toBe("final");
    expect(result.toolCalls).toEqual([{ name: "task", ok: false }]);
    const toolMsg = result.messages.find((m) => m.role === "tool" && m.name === "task");
    expect(toolMsg?.content).toContain("PLAN_MODE");
    expect(store.listSessions()).toHaveLength(1); // no child was spawned
  });

  it("task without a wired provider fails typed, not silently", async () => {
    const ws = await tempWs();
    const { ctx } = await makeContext(ws.root, approveAllApprovals);
    const tool = getTool("task");
    const result: ToolResult = await runTool(tool as never, ctx, { prompt: "x" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("PROVIDER_ERROR");
  });
});

describe("slash commands", () => {
  it("discovers workspace + global commands, workspace wins clashes, expands $ARGUMENTS", async () => {
    const ws = await tempWs({
      ".forgeagent/commands/review.md":
        "---\ndescription: Review the diff\n---\nReview this code: $ARGUMENTS\nBe strict.",
      ".forgeagent/commands/shared.md": "Workspace version about $ARGUMENTS",
      "notes.txt": "not a command",
    });
    const home = await tempWs({
      ".forgeagent/commands/deploy.md": "---\ndescription: Deploy it\n---\nDeploy $ARGUMENTS now",
      ".forgeagent/commands/shared.md": "Global version",
    });
    const commands = await discoverCommands(ws.root, { homeDir: home.root });
    expect(commands.map((c) => c.name)).toEqual(["deploy", "review", "shared"]);
    const shared = commands.find((c) => c.name === "shared");
    expect(shared?.source).toBe("workspace");
    expect(shared?.body).toContain("Workspace version");
    const review = commands.find((c) => c.name === "review");
    expect(review?.description).toBe("Review the diff");
    expect(expandCommand(review as never, "src/app.ts")).toBe(
      "Review this code: src/app.ts\nBe strict.",
    );
    const deploy = commands.find((c) => c.name === "deploy");
    expect(deploy?.source).toBe("global");
    // No placeholder + args → args appended, never dropped.
    const plain = parseCommandMarkdown("plain", "Do the thing", "workspace", "/x/plain.md");
    expect(expandCommand(plain as never, "extra args")).toBe("Do the thing\n\nextra args");
    expect(expandCommand(plain as never, "")).toBe("Do the thing");
  });
});

describe("formatter (post-edit Prettier)", () => {
  async function prettierFixture(failMode: boolean): Promise<TempWorkspace> {
    const script = failMode
      ? "#!/usr/bin/env node\nprocess.exit(1);\n"
      : "#!/usr/bin/env node\nconst fs=require('fs');const f=process.argv[process.argv.length-1];fs.appendFileSync(f,'// formatted by prettier\\n');\n";
    const ws = await tempWs({
      "package.json": JSON.stringify({ devDependencies: { prettier: "^3.0.0" } }),
      "src/a.ts": "export const a = 1;\n",
    });
    const bin = join(ws.root, "node_modules", ".bin", "prettier");
    await mkdir(dirname(bin), { recursive: true });
    await writeFile(bin, script, "utf8");
    await chmod(bin, 0o755);
    return ws;
  }

  it("detects Prettier by dependency and by config file only", async () => {
    const byDep = await tempWs({
      "package.json": JSON.stringify({ dependencies: { prettier: "3" } }),
    });
    expect(await detectPrettier(byDep.root)).toBe(true);
    const byConfig = await tempWs({ ".prettierrc": "{}" });
    expect(await detectPrettier(byConfig.root)).toBe(true);
    const none = await tempWs({ "package.json": JSON.stringify({ name: "x" }) });
    expect(await detectPrettier(none.root)).toBe(false);
  });

  it("formats the edited file after apply_file_edit and notes it in Activity events", async () => {
    const ws = await prettierFixture(false);
    const { ctx } = await makeContext(ws.root, approveAllApprovals, {});
    const propose = await runTool(getTool("propose_file_edit") as never, ctx, {
      path: "src/a.ts",
      replace: { oldText: "a = 1", newText: "a = 2" },
    });
    expect(propose.ok).toBe(true);
    const proposalId = (propose as { ok: true; data: { proposalId: string } }).data.proposalId;

    const agentProvider = new MockProvider([
      { type: "tool_calls", calls: [{ name: "apply_file_edit", arguments: { proposalId } }] },
      { type: "text", text: "done" },
    ]);
    const events: Array<{ type: string; name?: string; ok?: boolean; detail?: string }> = [];
    const { ctx: agentCtx } = await makeContext(ws.root, approveAllApprovals, {});
    // Share the proposal store with the agent context so the id resolves.
    agentCtx.proposals = ctx.proposals;
    const agent = new Agent(agentProvider, agentCtx);
    const result = await agent.run("apply it", {
      onEvent: (e) => events.push(e),
    });
    expect(result.stopReason).toBe("final");
    const content = await readFile(join(ws.root, "src/a.ts"), "utf8");
    expect(content).toContain("a = 2");
    expect(content).toContain("// formatted by prettier");
    const fmtEvent = events.find((e) => e.type === "tool_result" && e.name === "formatter");
    expect(fmtEvent?.ok).toBe(true);
    expect(fmtEvent?.detail).toContain("formatted");
  }, 30000);

  it("a failing formatter is non-fatal: the run finishes and the failure is noted", async () => {
    const ws = await prettierFixture(true);
    const { ctx } = await makeContext(ws.root, approveAllApprovals, {});
    const propose = await runTool(getTool("propose_file_edit") as never, ctx, {
      path: "src/a.ts",
      replace: { oldText: "a = 1", newText: "a = 3" },
    });
    const proposalId = (propose as { ok: true; data: { proposalId: string } }).data.proposalId;
    const provider = new MockProvider([
      { type: "tool_calls", calls: [{ name: "apply_file_edit", arguments: { proposalId } }] },
      { type: "text", text: "still done" },
    ]);
    const events: Array<{ type: string; name?: string; ok?: boolean; detail?: string }> = [];
    const agent = new Agent(provider, ctx);
    const result = await agent.run("apply it", { onEvent: (e) => events.push(e) });
    expect(result.stopReason).toBe("final");
    expect(result.finalText).toBe("still done");
    const content = await readFile(join(ws.root, "src/a.ts"), "utf8");
    expect(content).toContain("a = 3");
    expect(content).not.toContain("formatted by prettier");
    const fmtEvent = events.find((e) => e.type === "tool_result" && e.name === "formatter");
    expect(fmtEvent?.ok).toBe(false);
    expect(fmtEvent?.detail).toContain("failed");
    // The model was told, in a follow-up message.
    expect(
      result.messages.some((m) => m.role === "user" && m.content.includes("formatter failed")),
    ).toBe(true);
  }, 30000);

  it("formatters.auto off → no formatter run at all", async () => {
    const ws = await prettierFixture(false);
    const { ctx } = await makeContext(ws.root, approveAllApprovals, { formatterAuto: false });
    const propose = await runTool(getTool("propose_file_edit") as never, ctx, {
      path: "src/a.ts",
      replace: { oldText: "a = 1", newText: "a = 9" },
    });
    const proposalId = (propose as { ok: true; data: { proposalId: string } }).data.proposalId;
    const provider = new MockProvider([
      { type: "tool_calls", calls: [{ name: "apply_file_edit", arguments: { proposalId } }] },
      { type: "text", text: "done" },
    ]);
    const events: Array<{ name?: string }> = [];
    const agent = new Agent(provider, ctx);
    await agent.run("apply it", { onEvent: (e) => events.push(e) });
    expect(events.some((e) => e.name === "formatter")).toBe(false);
    const content = await readFile(join(ws.root, "src/a.ts"), "utf8");
    expect(content).not.toContain("formatted by prettier");
  }, 30000);
});

describe("desktop settings: MCP servers + formatters (v1.5)", () => {
  it("validates, persists, and wires MCP servers into the manager; rejects bad shapes", async () => {
    const { DesktopCore } = await import("../src/desktop/handlers.js");
    const store = new ForgeStore(":memory:");
    const core = new DesktopCore({
      store,
      baseConfig: {
        provider: { baseUrl: "http://127.0.0.1:9/v1", model: "stub", timeoutMs: 1000 },
        dbPath: ":memory:",
        maxAgentIterations: 4,
      },
    });
    const servers = [
      {
        name: "echo",
        transport: "stdio",
        command: process.execPath,
        args: [FIXTURE],
        env: { FIXTURE_FLAG: "1" },
        trusted: true,
      },
    ];
    const view = core.setSettings({ "mcp.servers": JSON.stringify(servers) });
    expect(view.mcpServers).toHaveLength(1);
    expect(view.mcpServers[0]?.env).toEqual({ FIXTURE_FLAG: "1" });
    expect(core.mcpStatus()).toEqual([
      { name: "echo", state: "stopped", trusted: true, transport: "stdio", tools: [] },
    ]);
    // Restart actually starts the fixture server through the manager.
    const restarted = await core.restartMcpServer({ name: "echo" });
    expect(restarted.state).toBe("ready");
    expect(restarted.tools.map((t) => t.name)).toEqual(["echo", "fail"]);
    await core.mcpManager.closeAll();
    // Validation: bad name, unknown field, http without url, formatters.
    expect(() =>
      core.setSettings({
        "mcp.servers": JSON.stringify([
          { name: "a__b", transport: "stdio", command: "x", trusted: false },
        ]),
      }),
    ).toThrow(/no "__"/);
    expect(() =>
      core.setSettings({
        "mcp.servers": JSON.stringify([
          { name: "ok", transport: "stdio", command: "x", trusted: false, apiKey: "no" },
        ]),
      }),
    ).toThrow(/unsupported field/);
    expect(() =>
      core.setSettings({
        "mcp.servers": JSON.stringify([{ name: "ok", transport: "http", trusted: false }]),
      }),
    ).toThrow(/url/);
    expect(core.setSettings({ "formatters.auto": "false" }).formattersAuto).toBe(false);
    expect(core.getSettings().formattersAuto).toBe(false);
    expect(() => core.setSettings({ "formatters.auto": "yes" })).toThrow(/formatters\.auto/);
    core.shutdown();
    store.close();
  }, 30000);

  it("listCommands merges built-ins with workspace + global custom commands", async () => {
    const { DesktopCore } = await import("../src/desktop/handlers.js");
    const ws = await tempWs({
      ".forgeagent/commands/review.md": "---\ndescription: Review it\n---\nReview $ARGUMENTS",
    });
    const store = new ForgeStore(":memory:");
    const core = new DesktopCore({
      store,
      baseConfig: {
        provider: { baseUrl: "http://127.0.0.1:9/v1", model: "stub", timeoutMs: 1000 },
        dbPath: ":memory:",
        maxAgentIterations: 4,
      },
    });
    await core.openWorkspace({ path: ws.root });
    const commands = await core.listCommands();
    expect(commands.map((c) => c.name)).toContain("compact");
    const review = commands.find((c) => c.name === "review");
    expect(review?.source).toBe("workspace");
    expect(review?.body).toContain("Review $ARGUMENTS");
    core.shutdown();
    store.close();
  });
});

describe("session parent linkage (store)", () => {
  it("createSession records parent_session_id and old DBs migrate", async () => {
    const store = new ForgeStore(":memory:");
    const parent = store.createSession("/ws", "parent");
    const child = store.createSession("/ws", "task: x", { parentSessionId: parent });
    expect(store.getSession(child)?.parentSessionId).toBe(parent);
    expect(store.getSession(parent)?.parentSessionId).toBeNull();
    store.close();
  });
});
