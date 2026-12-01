import { stat } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { denyAllApprovals } from "../src/policy/policy.js";
import { LIMITS } from "../src/shared/limits.js";
import { getTool } from "../src/tools/registry.js";
import { classifyCommand, type RunCommandData } from "../src/tools/run-command.js";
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
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root, denyAllApprovals);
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

  it("rejects a cwd outside the workspace and honours an inside cwd", async () => {
    const ws = await makeTempWorkspace({ "src/f.txt": "x" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const escape = await runTool(mustTool("run_command"), ctx, {
        command: NODE,
        args: ["-e", "process.stdout.write('nope')"],
        cwd: "../",
      });
      expect(escape.ok).toBe(false);
      if (!escape.ok) expect(escape.error.code).toBe("PATH_ESCAPE");

      const inside = await runOk(ctx, {
        command: NODE,
        args: ["-e", "process.stdout.write(process.cwd())"],
        cwd: "src",
      });
      expect(inside.cwd).toBe("src");
      expect(inside.stdout.replace(/\\/g, "/")).toContain("/src");
    } finally {
      store.close();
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

  it("flags network uploads but not plain downloads or installs", () => {
    expect(classifyCommand("curl", ["-d", "a=b", "https://example.com"]).level).toBe("elevated");
    expect(classifyCommand("curl", ["--upload-file", "f", "https://example.com"]).level).toBe(
      "elevated",
    );
    expect(classifyCommand("curl", ["-f", "https://example.com/file"]).level).toBe("standard");
    expect(classifyCommand("curl", ["https://example.com"]).level).toBe("standard");
    expect(classifyCommand("npm", ["install"]).level).toBe("standard");
    expect(classifyCommand("node", ["-e", "console.log(1)"]).level).toBe("standard");
  });
});
