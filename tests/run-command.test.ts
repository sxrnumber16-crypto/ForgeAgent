import { stat } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { denyAllApprovals } from "../src/policy/policy.js";
import { LIMITS } from "../src/shared/limits.js";
import { getTool } from "../src/tools/registry.js";
import {
  classifyCommand,
  resolveSpawnTarget,
  shimJsEntryFromText,
  type RunCommandData,
} from "../src/tools/run-command.js";
import { runTool } from "../src/tools/types.js";
import { makeContext, makeTempWorkspace } from "./helpers.js";

const NODE = process.execPath;

function mustTool(name: string) {
  const t = getTool(name);
  if (!t) throw new Error(`tool missing: ${name}`);
  return t;
}

async function runOk(
  ctx: Parameters<typeof runTool>[1],
  input: Record<string, unknown>,
): Promise<RunCommandData> {
  const r = await runTool(mustTool("run_command"), ctx, input);
  if (!r.ok) throw new Error(`run_command failed: ${r.error.code} ${r.error.message}`);
  return r.data as RunCommandData;
}

describe("run_command", () => {
  it("runs an approved command and captures stdout with exit code 0", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const data = await runOk(ctx, {
        command: NODE,
        args: ["-e", "process.stdout.write('hello from child')"],
      });
      expect(data.exitCode).toBe(0);
      expect(data.stdout).toBe("hello from child");
      expect(data.timedOut).toBe(false);
      expect(data.cwd).toBe("");
      expect(data.risk.level).toBe("standard");
      const audit = store.listAudit(ctx.sessionId);
      expect(audit.some((e) => e.kind === "approval" && e.ok)).toBe(true);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("approval denied ⇒ nothing executes (marker file is never created)", async () => {
    // v1.2: a workspace-local command no longer asks under the smart
    // policy, so the deny path is exercised in Strict mode, where every
    // command asks and the handler's "no" is final.
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root, denyAllApprovals, {
      strictApprovals: true,
    });
    try {
      const r = await runTool(mustTool("run_command"), ctx, {
        command: NODE,
        args: ["-e", "require('node:fs').writeFileSync('marker.txt', 'ran')"],
      });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("APPROVAL_DENIED");
      await expect(stat(join(ws.root, "marker.txt"))).rejects.toThrow();
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("timeout kills the process tree and returns timedOut quickly", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const started = Date.now();
      const data = await runOk(ctx, {
        command: NODE,
        args: ["-e", "setTimeout(() => {}, 5000)"],
        timeoutMs: 300,
      });
      const elapsed = Date.now() - started;
      expect(data.timedOut).toBe(true);
      expect(data.exitCode).toBeNull();
      expect(elapsed).toBeLessThan(4000);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("caps captured output per stream and flags truncation", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const data = await runOk(ctx, {
        command: NODE,
        args: ["-e", "process.stdout.write('x'.repeat(300000))"],
      });
      expect(data.exitCode).toBe(0);
      expect(data.stdoutTruncated).toBe(true);
      expect(Buffer.byteLength(data.stdout, "utf8")).toBeLessThanOrEqual(
        LIMITS.maxCommandOutputBytes,
      );
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("an outside cwd asks (denied ⇒ APPROVAL_DENIED, approved ⇒ runs there); an inside cwd is honoured", async () => {
    // v1.2: the sandbox no longer hard-rejects an outside cwd — it asks.
    const ws = await makeTempWorkspace({ "src/f.txt": "x" });
    const denied = await makeContext(ws.root, denyAllApprovals);
    const allowed = await makeContext(ws.root);
    try {
      const escape = await runTool(mustTool("run_command"), denied.ctx, {
        command: NODE,
        args: ["-e", "process.stdout.write('nope')"],
        cwd: "../",
      });
      expect(escape.ok).toBe(false);
      if (!escape.ok) expect(escape.error.code).toBe("APPROVAL_DENIED");

      const outside = await runOk(allowed.ctx, {
        command: NODE,
        args: ["-e", "process.stdout.write(process.cwd())"],
        cwd: "../",
      });
      expect(outside.stdout.replace(/\\/g, "/")).not.toContain(ws.root.replace(/\\/g, "/") + "/");

      const inside = await runOk(allowed.ctx, {
        command: NODE,
        args: ["-e", "process.stdout.write(process.cwd())"],
        cwd: "src",
      });
      expect(inside.cwd).toBe("src");
      expect(inside.stdout.replace(/\\/g, "/")).toContain("/src");
    } finally {
      denied.store.close();
      allowed.store.close();
      await ws.cleanup();
    }
  });

  it("strips secret-named environment variables from the child", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    process.env["FORGEAGENT_API_KEY"] = "fake-test-key";
    process.env["FORGEAGENT_VISIBLE_MARKER"] = "visible-yes";
    try {
      const data = await runOk(ctx, {
        command: NODE,
        args: [
          "-e",
          "process.stdout.write((process.env.FORGEAGENT_API_KEY ?? 'absent') + '|' + (process.env.FORGEAGENT_VISIBLE_MARKER ?? 'missing'))",
        ],
      });
      expect(data.stdout).toBe("absent|visible-yes");
    } finally {
      delete process.env["FORGEAGENT_API_KEY"];
      delete process.env["FORGEAGENT_VISIBLE_MARKER"];
      store.close();
      await ws.cleanup();
    }
  });
});

describe("classifyCommand", () => {
  it("flags recursive/forced deletion as elevated", () => {
    expect(classifyCommand("rm", ["-rf", "/tmp/x"]).level).toBe("elevated");
    expect(classifyCommand("rm", ["-r", "dir"]).level).toBe("elevated");
    expect(classifyCommand("del", ["/s", "/q", "x"]).level).toBe("elevated");
    expect(classifyCommand("rmdir", ["/s", "x"]).level).toBe("elevated");
    expect(classifyCommand("powershell", ["-Command", "Remove-Item -Recurse -Force x"]).level).toBe(
      "elevated",
    );
    expect(classifyCommand("rm", ["old.txt"]).level).toBe("standard");
  });

  it("flags destructive git operations as elevated", () => {
    expect(classifyCommand("git", ["push", "origin", "main"]).level).toBe("elevated");
    expect(classifyCommand("git", ["reset", "--hard", "HEAD"]).level).toBe("elevated");
    expect(classifyCommand("git", ["clean", "-fd"]).level).toBe("elevated");
    expect(classifyCommand("git", ["checkout", "--", "."]).level).toBe("elevated");
    expect(classifyCommand("git", ["branch", "-D", "old"]).level).toBe("elevated");
    expect(classifyCommand("git", ["status"]).level).toBe("standard");
  });

  it("flags privilege, disk, shutdown, and credential access as elevated", () => {
    expect(classifyCommand("sudo", ["ls"]).level).toBe("elevated");
    expect(classifyCommand("format", ["C:"]).level).toBe("elevated");
    expect(classifyCommand("dd", ["if=/dev/zero", "of=/dev/sda"]).level).toBe("elevated");
    expect(classifyCommand("shutdown", ["/s"]).level).toBe("elevated");
    expect(classifyCommand("env", []).level).toBe("elevated");
    expect(classifyCommand("printenv", []).level).toBe("elevated");
    expect(classifyCommand("cat", [".env"]).level).toBe("elevated");
    expect(classifyCommand("cat", ["~/.ssh/id_rsa"]).level).toBe("elevated");
  });

  it("flags network uploads and installs, but not plain downloads", () => {
    expect(classifyCommand("curl", ["-d", "a=b", "https://example.com"]).level).toBe("elevated");
    expect(classifyCommand("curl", ["--upload-file", "f", "https://example.com"]).level).toBe(
      "elevated",
    );
    expect(classifyCommand("curl", ["-f", "https://example.com/file"]).level).toBe("standard");
    expect(classifyCommand("curl", ["https://example.com"]).level).toBe("standard");
    // v1.2: installs are an always-ask category of their own.
    const npmInstall = classifyCommand("npm", ["install"]);
    expect(npmInstall.level).toBe("elevated");
    expect(npmInstall.categories).toContain("install");
    expect(classifyCommand("node", ["-e", "console.log(1)"]).level).toBe("standard");
  });
});

describe("Windows spawn resolution helpers (v1.6.1)", () => {
  // The win32 branch of resolveSpawnTarget cannot execute on this
  // platform, but the shim formats it depends on are pinned here with
  // the real texts npm generates on Windows.
  const PRETTIER_CMD = [
    "@ECHO off",
    "GOTO start",
    ":find_dp0",
    "SET dp0=%~dp0",
    "EXIT /b",
    ":start",
    "SETLOCAL",
    "CALL :find_dp0",
    'IF EXIST "%dp0%\\node.exe" (',
    '  SET "_prog=%dp0%\\node.exe"',
    ") ELSE (",
    '  SET "_prog=node"',
    "  SET PATHEXT=%PATHEXT:;.JS;=;%",
    ")",
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\..\\prettier\\bin\\prettier.cjs" %*',
    "",
  ].join("\r\n");

  const NPM_CMD = [
    "@ECHO OFF",
    "SETLOCAL",
    'SET "NODE_EXE=%~dp0\\node.exe"',
    'SET "NPM_PREFIX_JS=%~dp0\\node_modules\\npm\\bin\\npm-prefix.js"',
    'SET "NPM_CLI_JS=%~dp0\\node_modules\\npm\\bin\\npm-cli.js"',
    '"%NODE_EXE%" "%NPM_CLI_JS%" %*',
    "",
  ].join("\r\n");

  const PRETTIER_SH =
    '#!/bin/sh\nbasedir=$(dirname "$0")\n' +
    '"$basedir/node" "$basedir/../prettier/bin/prettier.cjs" "$@"\n';

  it("extracts the JS entry from an npm-generated .cmd shim", () => {
    expect(shimJsEntryFromText(PRETTIER_CMD)).toBe("..\\prettier\\bin\\prettier.cjs");
  });

  it("prefers the invoked entry (npm-cli.js) over earlier SET-line entries", () => {
    expect(shimJsEntryFromText(NPM_CMD)).toBe("node_modules\\npm\\bin\\npm-cli.js");
  });

  it("extracts the JS entry from the POSIX sh shim npm writes alongside", () => {
    expect(shimJsEntryFromText(PRETTIER_SH)).toBe("../prettier/bin/prettier.cjs");
  });

  it("returns null for a batch file that wraps no Node entry", () => {
    expect(shimJsEntryFromText("@ECHO OFF\r\necho hello\r\n")).toBeNull();
  });

  it("resolveSpawnTarget is a pass-through off Windows", async () => {
    const target = await resolveSpawnTarget("npm", ["run", "typecheck"], {
      cwd: "/tmp",
      env: process.env,
    });
    if (process.platform === "win32") {
      // On Windows the bare name must resolve away from the .cmd shim.
      expect(target.command.toLowerCase()).not.toBe("npm");
    } else {
      expect(target).toEqual({ command: "npm", args: ["run", "typecheck"] });
    }
  });
});
