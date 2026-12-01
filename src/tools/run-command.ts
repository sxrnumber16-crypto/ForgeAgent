import { spawn, type ChildProcess } from "node:child_process";
import { basename } from "node:path";
import { z } from "zod";
import { ForgeError } from "../shared/errors.js";
import { LIMITS } from "../shared/limits.js";
import { isSecretPath } from "../workspace/paths.js";
import type { Tool } from "./types.js";

const schema = z
  .object({
    command: z.string().min(1).max(500),
    args: z.array(z.string().max(2000)).max(64).optional(),
    cwd: z.string().min(1).max(500).optional(),
    timeoutMs: z.number().int().positive().max(LIMITS.commandTimeoutMs).optional(),
    reason: z.string().max(500).optional(),
  })
  .strict();

type Input = z.infer<typeof schema>;

export type CommandRiskLevel = "standard" | "elevated";

export interface CommandRisk {
  level: CommandRiskLevel;
  reasons: string[];
}

const EXECUTABLE_SUFFIX = /\.(exe|cmd|bat|com|ps1)$/i;

function executableName(command: string): string {
  return basename(command).toLowerCase().replace(EXECUTABLE_SUFFIX, "");
}

function hasShortFlag(args: string[], letters: string): boolean {
  return args.some((a) => /^-[a-z]+$/i.test(a) && [...letters].some((l) => a.includes(l)));
}

/**
 * Classifies a command for the approval prompt (PRD FR-06: destructive
 * commands, privilege escalation, disk formatting, credential access and
 * broad deletion require elevated attention). "Elevated" never auto-blocks
 * in the MVP and never auto-approves: it is surfaced to the human, who
 * decides, and recorded in the audit trail. Package installs that run
 * scripts (e.g. `npm install`) are deliberately standard — they are a
 * normal, repetitive part of the build/test loop.
 */
export function classifyCommand(command: string, args: string[]): CommandRisk {
  const reasons: string[] = [];
  const exe = executableName(command);
  const lowerArgs = args.map((a) => a.toLowerCase());
  const joined = lowerArgs.join(" ");

  // Broad / recursive / forced deletion.
  if (
    exe === "rm" &&
    (hasShortFlag(lowerArgs, "r") ||
      hasShortFlag(lowerArgs, "f") ||
      lowerArgs.includes("--recursive") ||
      lowerArgs.includes("--force"))
  ) {
    reasons.push("recursive or forced deletion (rm)");
  }
  if (
    (exe === "del" || exe === "erase") &&
    (lowerArgs.includes("/s") || lowerArgs.includes("/q"))
  ) {
    reasons.push("recursive or quiet deletion (del /s /q)");
  }
  if ((exe === "rmdir" || exe === "rd") && lowerArgs.includes("/s")) {
    reasons.push("recursive directory deletion (rmdir /s)");
  }
  if (
    (joined.includes("remove-item") || exe === "remove-item") &&
    (joined.includes("-recurse") || joined.includes("-force"))
  ) {
    reasons.push("recursive or forced deletion (Remove-Item)");
  }

  // Disk / format tools.
  if (
    exe === "format" ||
    exe === "diskpart" ||
    exe === "dd" ||
    exe.startsWith("mkfs") ||
    exe === "fdisk" ||
    exe === "parted"
  ) {
    reasons.push("disk or format tool");
  }

  // Privilege escalation.
  if (["sudo", "runas", "su", "doas", "pkexec"].includes(exe)) {
    reasons.push("privilege escalation");
  }

  // Shutdown / reboot.
  if (["shutdown", "reboot", "halt", "poweroff"].includes(exe)) {
    reasons.push("shutdown or reboot");
  }

  // Credential / secret access: naming a secret file, a credential store,
  // or dumping the whole environment.
  const namesSecret = args.some((a) => {
    const base = basename(a.replace(/\\/g, "/"));
    return isSecretPath(base) || base === ".env" || a.toLowerCase().includes("credential");
  });
  if (namesSecret || joined.includes("id_rsa") || joined.includes("id_ed25519")) {
    reasons.push("names a secret file or credential store");
  }
  if ((exe === "env" || exe === "printenv") && args.length === 0) {
    reasons.push("dumps the full process environment");
  }
  if (exe === "set" && args.length === 0) {
    reasons.push("dumps the full shell environment");
  }
  if (
    ["cmdkey", "secret-tool"].includes(exe) ||
    (exe === "security" && lowerArgs.includes("find-generic-password"))
  ) {
    reasons.push("accesses an OS credential store");
  }

  // Destructive git operations (history rewrite / work discard / publish).
  if (exe === "git" && lowerArgs.length > 0) {
    const sub = lowerArgs[0] as string;
    if (sub === "push") reasons.push("git push publishes history");
    if (sub === "reset" && lowerArgs.includes("--hard")) {
      reasons.push("git reset --hard discards work");
    }
    if (sub === "clean" && hasShortFlag(lowerArgs.slice(1), "f")) {
      reasons.push("git clean -f deletes untracked files");
    }
    if (sub === "checkout" && lowerArgs.includes("--") && lowerArgs.includes(".")) {
      reasons.push("git checkout -- . discards local changes");
    }
    if (sub === "branch" && lowerArgs.includes("-d")) {
      reasons.push("git branch -D force-deletes a branch");
    }
  }

  // Network tools carrying an upload payload (plain downloads stay standard).
  // Note: curl's upload flag is the capital "-F" (--form); the lowercase
  // "-f" is --fail and is NOT an upload, so case matters for that one flag.
  if (exe === "curl" || exe === "wget") {
    const hasUpload = args.some((a) => {
      const la = a.toLowerCase();
      return (
        la === "-d" ||
        la === "-t" ||
        la.startsWith("--data") ||
        la.startsWith("--upload-file") ||
        a === "-F" ||
        la === "--form" ||
        la.startsWith("--form=")
      );
    });
    if (hasUpload) reasons.push("network request with an upload payload");
  }

  return { level: reasons.length > 0 ? "elevated" : "standard", reasons };
}

const SENSITIVE_ENV_NAME = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i;

/**
 * Builds the child environment from the current process environment with
 * every variable whose name looks like a key, token, secret, password or
 * credential REMOVED (PRD §11: never expose environment secrets). This
 * keeps values such as FORGEAGENT_API_KEY out of the child process and
 * therefore out of anything it prints. Values are never logged.
 */
export function buildChildEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(source)) {
    if (SENSITIVE_ENV_NAME.test(name)) continue;
    if (value !== undefined) env[name] = value;
  }
  return env;
}

/** Kills a spawned process and its whole tree, on both Windows and POSIX. */
function killProcessTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === "win32") {
    // taskkill /T kills the tree rooted at the pid; /F forces termination.
    const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      shell: false,
      stdio: "ignore",
    });
    killer.on("error", () => child.kill("SIGKILL"));
    return;
  }
  // The child was spawned detached on POSIX, so it leads its own process
  // group; killing the negative pid kills the whole group.
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

class OutputCollector {
  private chunks: Buffer[] = [];
  private kept = 0;
  truncated = false;

  constructor(private readonly cap: number) {}

  push(chunk: Buffer): void {
    if (this.kept >= this.cap) {
      this.truncated = true;
      return; // keep draining the pipe, but store nothing more
    }
    const room = this.cap - this.kept;
    if (chunk.length > room) {
      this.chunks.push(chunk.subarray(0, room));
      this.kept += room;
      this.truncated = true;
    } else {
      this.chunks.push(chunk);
      this.kept += chunk.length;
    }
  }

  text(): string {
    return Buffer.concat(this.chunks, this.kept).toString("utf8");
  }
}

export interface RunCommandData {
  command: string;
  args: string[];
  /** Workspace-relative working directory, forward slashes ("" = root). */
  cwd: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  aborted: boolean;
  durationMs: number;
  startedAt: string;
  stdout: string;
  stderr: string;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  risk: CommandRisk;
}

/**
 * Approval-gated terminal execution (PRD FR-06). Safety choices, all
 * deliberate and documented:
 *  - spawn with `shell: false`: the command is an executable name/path and
 *    args are a separate array, so shell metacharacters in arguments are
 *    NEVER interpreted by a shell.
 *  - EVERY command requires explicit approval; the approval request shows
 *    the exact command, args, resolved cwd and risk classification.
 *  - cwd is resolved through the workspace sandbox before anything runs.
 *  - The child environment has secret-named variables stripped.
 *  - stdout/stderr are captured separately with per-stream byte caps;
 *    timeout and caller cancellation kill the whole process tree.
 * A non-zero exit code is a normal result (data), not a tool error — the
 * build/test loop needs the real output either way. Timeouts likewise
 * return a result with `timedOut: true` rather than throwing.
 */
export const runCommandTool: Tool<Input, RunCommandData> = {
  name: "run_command",
  description:
    "Run a terminal command inside the workspace. Requires explicit user approval for EVERY command. No shell is used: the command is an executable plus a separate argument array. Returns exit code, timedOut flag, and capped stdout/stderr.",
  risk: "execute",
  schema,
  parameters: {
    type: "object",
    properties: {
      command: { type: "string", description: "Executable name or path (no shell syntax)" },
      args: { type: "array", items: { type: "string" } },
      cwd: { type: "string", description: "Workspace-relative working directory" },
      timeoutMs: { type: "number", description: "Timeout in milliseconds (capped)" },
      reason: { type: "string", description: "Why this command is being run" },
    },
    required: ["command"],
    additionalProperties: false,
  },
  async execute(ctx, input) {
    const args = input.args ?? [];
    const { abs: cwdAbs, rel: cwdRel } = ctx.workspace.resolve(input.cwd ?? ".");
    const risk = classifyCommand(input.command, args);
    const timeoutMs = Math.min(input.timeoutMs ?? LIMITS.commandTimeoutMs, LIMITS.commandTimeoutMs);
    const commandLine = [input.command, ...args].join(" ");

    const approved = await ctx.approvals({
      tool: "run_command",
      summary: `Run command: ${commandLine}`,
      detail: [
        `Command: ${commandLine}`,
        `Working directory: ${cwdRel === "" ? "(workspace root)" : cwdRel}`,
        `Risk: ${risk.level}${risk.reasons.length > 0 ? ` — ${risk.reasons.join("; ")}` : ""}`,
        `Timeout: ${timeoutMs} ms`,
        ...(input.reason ? [`Reason: ${input.reason}`] : []),
      ].join("\n"),
    });
    ctx.store.recordAudit({
      sessionId: ctx.sessionId,
      kind: "approval",
      tool: "run_command",
      summary: approved ? `Approved command: ${commandLine}` : `Denied command: ${commandLine}`,
      ok: approved,
      detail: { risk: risk.level, reasons: risk.reasons, cwd: cwdRel },
    });
    if (!approved) {
      throw new ForgeError(
        "APPROVAL_DENIED",
        `The user did not approve running: ${commandLine}. Nothing was executed.`,
      );
    }

    const startedAt = new Date();
    const result = await new Promise<RunCommandData>((resolvePromise, rejectPromise) => {
      const child = spawn(input.command, args, {
        cwd: cwdAbs,
        shell: false,
        env: buildChildEnv(),
        // Own process group on POSIX so the timeout can kill the tree.
        detached: process.platform !== "win32",
        windowsHide: true,
      });
      const stdout = new OutputCollector(LIMITS.maxCommandOutputBytes);
      const stderr = new OutputCollector(LIMITS.maxCommandOutputBytes);
      child.stdout?.on("data", (c: Buffer) => stdout.push(c));
      child.stderr?.on("data", (c: Buffer) => stderr.push(c));

      let timedOut = false;
      let aborted = false;
      let settled = false;
      const timer = setTimeout(() => {
        timedOut = true;
        killProcessTree(child);
      }, timeoutMs);
      const onAbort = () => {
        aborted = true;
        killProcessTree(child);
      };
      if (ctx.signal) {
        if (ctx.signal.aborted) onAbort();
        else ctx.signal.addEventListener("abort", onAbort, { once: true });
      }

      child.on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ctx.signal?.removeEventListener("abort", onAbort);
        rejectPromise(
          new ForgeError(
            "COMMAND_ERROR",
            `Could not start command "${input.command}": ${err.message}`,
          ),
        );
      });
      child.on("close", (code, signal) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ctx.signal?.removeEventListener("abort", onAbort);
        resolvePromise({
          command: input.command,
          args,
          cwd: cwdRel,
          // When we terminated the process ourselves (timeout/abort) there is
          // no genuine exit code: Windows reports 1 for a taskkill-ed process
          // while POSIX reports null + signal. Normalise to null so results
          // are identical across platforms.
          exitCode: timedOut || aborted ? null : code,
          signal,
          timedOut,
          aborted,
          durationMs: Date.now() - startedAt.getTime(),
          startedAt: startedAt.toISOString(),
          stdout: stdout.text(),
          stderr: stderr.text(),
          stdoutTruncated: stdout.truncated,
          stderrTruncated: stderr.truncated,
          risk,
        });
      });
    });

    ctx.store.recordAudit({
      sessionId: ctx.sessionId,
      kind: "tool_call",
      tool: "run_command",
      summary: `Command finished: ${commandLine} (exit ${result.exitCode ?? "killed"})`,
      ok: result.exitCode === 0 && !result.timedOut,
      detail: {
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        aborted: result.aborted,
        durationMs: result.durationMs,
        risk: result.risk.level,
      },
    });
    return result;
  },
};
