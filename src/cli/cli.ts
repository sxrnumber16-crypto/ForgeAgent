import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { Agent } from "../agent-core/agent.js";
import { detectCheckCommands } from "../agent-core/project-commands.js";
import { approveAllApprovals, denyAllApprovals, type ApprovalHandler } from "../policy/policy.js";
import { MockProvider } from "../providers/mock.js";
import { OpenAICompatibleProvider } from "../providers/openai-compatible.js";
import type { ReasoningEffort } from "../providers/types.js";
import { loadConfig } from "../shared/config.js";
import { ForgeError, toForgeError } from "../shared/errors.js";
import { defaultSkillsDir } from "../skills/skills.js";
import { ForgeStore } from "../storage/db.js";
import { getTool } from "../tools/registry.js";
import { ProposalStore } from "../tools/proposals.js";
import { runTool, type ToolContext, type ToolResult } from "../tools/types.js";
import { Workspace } from "../workspace/workspace.js";

export interface CliIo {
  out: (s: string) => void;
  err: (s: string) => void;
  isTty: boolean;
  /** Interactive approval prompt; only used when no --yes/--no flag is given. */
  promptApproval?: (summary: string, detail?: string) => Promise<boolean>;
}

const USAGE = `ForgeAgent CLI (Milestones 1–3)

Usage:
  forgeagent list <workspace> [subpath]
  forgeagent read <workspace> <path>
  forgeagent search <workspace> <query>
  forgeagent manifest <workspace>
  forgeagent git-status <workspace>
  forgeagent git-diff <workspace> [--staged] [path]
  forgeagent edit <workspace> <path> (--replace <old> --with <new> | --content-file <file>) [--yes|--no]
  forgeagent check <workspace> [--yes|--no]
  forgeagent checkpoint <workspace> [--yes|--no]
  forgeagent test-connection
  forgeagent ask <workspace> <task...> [--mock]

Global flags:
  --db <path>   Audit/session database (default: ~/.forgeagent/forgeagent.sqlite)

Notes:
  - edit prints the unified diff and writes only after explicit approval:
    an interactive y/N prompt, or --yes as a per-invocation approval typed
    by you. Without a terminal and without --yes/--no, edits are denied.
    (The edit command always asks — it is a direct user action. The ask
    agent loop follows the smart approval policy below.)
  - Smart approval policy (v1.2): inside the workspace, the agent's
    edits and ordinary build/test/git commands run without prompting.
    Installs, publishing/deploys, privilege escalation, download-and-
    execute patterns, and anything touching paths outside the workspace
    ask first (prompt, or --yes/--no). Secret files are always refused.
    The desktop app's Strict mode setting (safety.strictApprovals in
    the shared settings store) makes ask prompt for everything, as
    before v1.2.
  - check detects the project's check commands (package.json test/build/
    typecheck scripts, pytest, cargo test) and runs each through the
    same policy gate as run_command. It prints each exit code and a
    final PASS/FAIL based on the real exit codes, and itself exits 0
    (all passed) or 1.
  - checkpoint creates a recovery checkpoint after approval: a git ref
    (refs/forgeagent/checkpoints/<id>) in git workspaces, otherwise a
    backup copy under .forgeagent/checkpoints/.
  - ask --mock uses the scripted mock provider (labelled as such), not a
    real model. Without --mock it uses FORGEAGENT_PROVIDER_URL /
    FORGEAGENT_MODEL (default local endpoint http://127.0.0.1:1234/v1).
    Bundled skills (skills/ folder) are listed to the model and can be
    loaded with the load_skill tool; the ui.effort setting is honoured.
`;

interface ParsedArgs {
  positionals: string[];
  flags: Map<string, string | true>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | true>();
  const valueFlags = new Set(["--db", "--replace", "--with", "--content-file"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a.startsWith("--")) {
      if (valueFlags.has(a)) {
        const v = argv[++i];
        if (v === undefined) throw new ForgeError("INVALID_INPUT", `Flag ${a} needs a value.`);
        flags.set(a, v);
      } else {
        flags.set(a, true);
      }
    } else {
      positionals.push(a);
    }
  }
  return { positionals, flags };
}

function printResult(io: CliIo, result: ToolResult): number {
  io.out(JSON.stringify(result, null, 2));
  return result.ok ? 0 : 1;
}

export async function runCli(argv: string[], ioOverride?: Partial<CliIo>): Promise<number> {
  const io: CliIo = {
    out: ioOverride?.out ?? ((s) => process.stdout.write(s + "\n")),
    err: ioOverride?.err ?? ((s) => process.stderr.write(s + "\n")),
    isTty: ioOverride?.isTty ?? Boolean(process.stdin.isTTY),
    ...(ioOverride?.promptApproval ? { promptApproval: ioOverride.promptApproval } : {}),
  };

  let parsed: ParsedArgs;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    io.err(toForgeError(err).message);
    io.err(USAGE);
    return 2;
  }
  const [command, ...rest] = parsed.positionals;
  if (!command || command === "--help" || command === "help") {
    io.out(USAGE);
    return command ? 0 : 2;
  }

  const config = loadConfig();
  const dbPath = (parsed.flags.get("--db") as string | undefined) ?? config.dbPath;

  const buildApprovals = (): ApprovalHandler => {
    if (parsed.flags.has("--yes")) {
      io.err("Approval mode: --yes given on the command line (explicit per-invocation approval).");
      return approveAllApprovals;
    }
    if (parsed.flags.has("--no")) return denyAllApprovals;
    if (io.promptApproval) {
      const prompt = io.promptApproval;
      return async (req) => prompt(req.summary, req.detail);
    }
    if (io.isTty) {
      return async (req) => {
        const rl = createInterface({ input: process.stdin, output: process.stderr });
        try {
          if (req.detail) io.err(req.detail);
          const answer = await rl.question(`Approve: ${req.summary} [y/N] `);
          return answer.trim().toLowerCase() === "y" || answer.trim().toLowerCase() === "yes";
        } finally {
          rl.close();
        }
      };
    }
    return denyAllApprovals;
  };

  const openContext = async (
    workspaceDir: string,
    opts: { forceStrict?: boolean } = {},
  ): Promise<{ ctx: ToolContext; store: ForgeStore }> => {
    const workspace = await Workspace.open(workspaceDir);
    const store = new ForgeStore(dbPath);
    const sessionId = store.createSession(workspace.root, `cli:${command}`);
    // The CLI shares the desktop app's settings store: Strict mode and
    // disabled skills set in the app apply here too (v1.2).
    const strictApprovals =
      opts.forceStrict === true || store.getSetting("safety.strictApprovals") === "true";
    let disabledSkills = new Set<string>();
    try {
      const raw = store.getSetting("skills.disabled");
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      if (Array.isArray(parsed)) {
        disabledSkills = new Set(parsed.filter((x): x is string => typeof x === "string"));
      }
    } catch {
      disabledSkills = new Set();
    }
    const ctx: ToolContext = {
      workspace,
      store,
      sessionId,
      approvals: buildApprovals(),
      proposals: new ProposalStore(),
      policy: { strictApprovals },
      skills: { dir: defaultSkillsDir(), disabled: disabledSkills },
    };
    return { ctx, store };
  };

  const needWorkspace = (): string => {
    const ws = rest[0];
    if (!ws)
      throw new ForgeError("INVALID_INPUT", `Command "${command}" needs a workspace folder.`);
    return ws;
  };

  const runNamedTool = async (
    name: string,
    input: unknown,
  ): Promise<{ code: number; result: ToolResult }> => {
    const tool = getTool(name);
    if (!tool) throw new ForgeError("UNKNOWN_TOOL", `Tool not registered: ${name}`);
    const { ctx, store } = await openContext(needWorkspace());
    try {
      const result = await runTool(tool, ctx, input);
      return { code: result.ok ? 0 : 1, result };
    } finally {
      store.close();
    }
  };

  try {
    switch (command) {
      case "list": {
        const { code, result } = await runNamedTool("list_files", {
          ...(rest[1] ? { path: rest[1] } : {}),
        });
        return printResult(io, result) === 0 ? code : code;
      }
      case "read": {
        const path = rest[1];
        if (!path) throw new ForgeError("INVALID_INPUT", "read needs a file path.");
        const { result } = await runNamedTool("read_file", { path });
        if (!result.ok) return printResult(io, result);
        const data = result.data as { content: string; truncated: boolean };
        io.out(data.content);
        if (data.truncated) io.err("[output truncated at the read size limit]");
        return 0;
      }
      case "search": {
        const query = rest.slice(1).join(" ");
        if (!query) throw new ForgeError("INVALID_INPUT", "search needs a query.");
        const { result } = await runNamedTool("search_files", { query });
        return printResult(io, result);
      }
      case "manifest": {
        const { result } = await runNamedTool("read_project_manifest", {});
        return printResult(io, result);
      }
      case "git-status": {
        const { result } = await runNamedTool("get_git_status", {});
        return printResult(io, result);
      }
      case "git-diff": {
        const { result } = await runNamedTool("get_git_diff", {
          ...(parsed.flags.has("--staged") ? { staged: true } : {}),
          ...(rest[1] ? { path: rest[1] } : {}),
        });
        return printResult(io, result);
      }
      case "edit": {
        const path = rest[1];
        if (!path) throw new ForgeError("INVALID_INPUT", "edit needs a file path.");
        const replaceOld = parsed.flags.get("--replace") as string | undefined;
        const replaceNew = parsed.flags.get("--with") as string | undefined;
        const contentFile = parsed.flags.get("--content-file") as string | undefined;
        const proposeInput: Record<string, unknown> = { path };
        if (contentFile) {
          proposeInput["newContent"] = await readFile(contentFile, "utf8");
        } else if (replaceOld !== undefined && replaceNew !== undefined) {
          proposeInput["replace"] = { oldText: replaceOld, newText: replaceNew };
        } else {
          throw new ForgeError(
            "INVALID_INPUT",
            "edit needs either --content-file <file> or --replace <old> --with <new>.",
          );
        }
        // The edit command is a direct user action with its own y/N
        // confirmation UX: it always asks, whatever the policy setting.
        const { ctx, store } = await openContext(needWorkspace(), { forceStrict: true });
        try {
          const proposeTool = getTool("propose_file_edit");
          const applyTool = getTool("apply_file_edit");
          if (!proposeTool || !applyTool) throw new ForgeError("INTERNAL", "Edit tools missing.");
          const proposal = await runTool(proposeTool, ctx, proposeInput);
          if (!proposal.ok) return printResult(io, proposal);
          const pdata = proposal.data as { proposalId: string; diff: string };
          io.out(pdata.diff || "(no changes)");
          const applied = await runTool(applyTool, ctx, { proposalId: pdata.proposalId });
          return printResult(io, applied);
        } finally {
          store.close();
        }
      }
      case "check": {
        const { ctx, store } = await openContext(needWorkspace());
        try {
          const commands = await detectCheckCommands(ctx.workspace);
          if (commands.length === 0) {
            io.out("No check commands detected for this workspace.");
            return 1;
          }
          const tool = getTool("run_command");
          if (!tool) throw new ForgeError("INTERNAL", "run_command tool missing.");
          let allPassed = true;
          for (const cmd of commands) {
            const result = await runTool(tool, ctx, {
              command: cmd.command,
              args: cmd.args,
              reason: `forgeagent check (${cmd.kind})`,
            });
            if (!result.ok) {
              io.out(`${cmd.label}: FAILED to run (${result.error.code}: ${result.error.message})`);
              allPassed = false;
              continue;
            }
            const data = result.data as {
              exitCode: number | null;
              timedOut: boolean;
            };
            io.out(
              `${cmd.label}: exit ${data.exitCode ?? "none"}${data.timedOut ? " (timed out)" : ""}`,
            );
            if (data.timedOut || data.exitCode !== 0) allPassed = false;
          }
          io.out(allPassed ? "PASS" : "FAIL");
          return allPassed ? 0 : 1;
        } finally {
          store.close();
        }
      }
      case "checkpoint": {
        const { result } = await runNamedTool("create_checkpoint", {});
        return printResult(io, result);
      }
      case "test-connection": {
        const provider = new OpenAICompatibleProvider({
          baseUrl: config.provider.baseUrl,
          model: config.provider.model,
          ...(config.provider.apiKey ? { apiKey: config.provider.apiKey } : {}),
          timeoutMs: config.provider.timeoutMs,
        });
        const report = await provider.testConnection();
        io.out(JSON.stringify(report, null, 2));
        return report.ok ? 0 : 1;
      }
      case "ask": {
        const task = rest.slice(1).join(" ");
        if (!task) throw new ForgeError("INVALID_INPUT", "ask needs a task description.");
        const { ctx, store } = await openContext(needWorkspace());
        try {
          const provider = parsed.flags.has("--mock")
            ? new MockProvider([
                { type: "tool_calls", calls: [{ name: "list_files", arguments: {} }] },
                {
                  type: "text",
                  text: "This answer came from the scripted MOCK provider, not a real model. It ran the real list_files tool on the workspace (see tool results); no model reasoning took place.",
                },
              ])
            : new OpenAICompatibleProvider({
                baseUrl: config.provider.baseUrl,
                model: config.provider.model,
                ...(config.provider.apiKey ? { apiKey: config.provider.apiKey } : {}),
                timeoutMs: config.provider.timeoutMs,
              });
          const agent = new Agent(provider, ctx);
          const effortSetting = store.getSetting("ui.effort");
          const effort: ReasoningEffort | undefined =
            effortSetting === "low" || effortSetting === "medium" || effortSetting === "high"
              ? effortSetting
              : undefined;
          const result = await agent.run(task, {
            maxIterations: config.maxAgentIterations,
            ...(effort ? { effort } : {}),
            onEvent: (e) => {
              if (e.type === "tool_call") io.err(`[tool] ${e.name ?? ""} …`);
              if (e.type === "tool_result")
                io.err(`[tool] ${e.name ?? ""} → ${e.ok ? "ok" : "failed"}`);
            },
          });
          io.out(result.finalText);
          io.err(
            `[done] stop=${result.stopReason} iterations=${result.iterations} checks=${result.checks.status}(attempts=${result.checks.attempts}) tools=${result.toolCalls
              .map((t) => `${t.name}:${t.ok ? "ok" : "fail"}`)
              .join(",")}`,
          );
          return result.stopReason === "final" ? 0 : 1;
        } finally {
          store.close();
        }
      }
      default:
        io.err(`Unknown command: ${command}`);
        io.err(USAGE);
        return 2;
    }
  } catch (err) {
    const fe = toForgeError(err);
    io.err(JSON.stringify({ ok: false, error: { code: fe.code, message: fe.message } }, null, 2));
    return 1;
  }
}
