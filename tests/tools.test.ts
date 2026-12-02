import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { denyAllApprovals } from "../src/policy/policy.js";
import { getTool } from "../src/tools/registry.js";
import { runTool } from "../src/tools/types.js";
import { makeContext, makeTempWorkspace } from "./helpers.js";

const exec = promisify(execFile);

function mustTool(name: string) {
  const t = getTool(name);
  if (!t) throw new Error(`tool missing: ${name}`);
  return t;
}

describe("tool input validation", () => {
  it("returns a structured INVALID_INPUT error instead of throwing", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "hi" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const result = await runTool(mustTool("read_file"), ctx, {});
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("INVALID_INPUT");
      const unknown = await runTool(mustTool("read_file"), ctx, { path: "a.txt", bogus: 1 });
      expect(unknown.ok).toBe(false);
      if (!unknown.ok) expect(unknown.error.code).toBe("INVALID_INPUT");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("a traversal attempt through read_file asks, and a refusal blocks it", async () => {
    // v1.2: an outside path is no longer hard-rejected with PATH_ESCAPE —
    // it raises an outside-access approval; a refusal blocks the read.
    const ws = await makeTempWorkspace({ "a.txt": "hi" });
    const { ctx, store } = await makeContext(ws.root, denyAllApprovals);
    try {
      const result = await runTool(mustTool("read_file"), ctx, { path: "../outside.txt" });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("APPROVAL_DENIED");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("propose → diff → apply flow", () => {
  it("applies a replace edit (auto-approved in-workspace) and the diff matches the change", async () => {
    const ws = await makeTempWorkspace({ "config.txt": "port: 3000\n" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const proposal = await runTool(mustTool("propose_file_edit"), ctx, {
        path: "config.txt",
        replace: { oldText: "port: 3000", newText: "port: 8080" },
      });
      expect(proposal.ok).toBe(true);
      if (!proposal.ok) return;
      const pdata = proposal.data as { proposalId: string; diff: string };
      expect(pdata.diff).toContain("-port: 3000");
      expect(pdata.diff).toContain("+port: 8080");

      const shown = await runTool(mustTool("show_diff"), ctx, { proposalId: pdata.proposalId });
      expect(shown.ok).toBe(true);
      if (shown.ok) expect((shown.data as { diff: string }).diff).toBe(pdata.diff);

      const applied = await runTool(mustTool("apply_file_edit"), ctx, {
        proposalId: pdata.proposalId,
      });
      expect(applied.ok).toBe(true);
      const content = await readFile(join(ws.root, "config.txt"), "utf8");
      expect(content).toBe("port: 8080\n");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("creates a new file through a proposal", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const proposal = await runTool(mustTool("propose_file_edit"), ctx, {
        path: "docs/notes.md",
        newContent: "# Notes\n",
      });
      expect(proposal.ok).toBe(true);
      if (!proposal.ok) return;
      const applied = await runTool(mustTool("apply_file_edit"), ctx, {
        proposalId: (proposal.data as { proposalId: string }).proposalId,
      });
      expect(applied.ok).toBe(true);
      expect(await readFile(join(ws.root, "docs/notes.md"), "utf8")).toBe("# Notes\n");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("denied approval leaves the file byte-identical", async () => {
    // v1.2: in-workspace edits apply without asking under the smart
    // policy, so the denial path is exercised in Strict mode.
    const original = "do not touch me\n";
    const ws = await makeTempWorkspace({ "a.txt": original });
    const { ctx, store } = await makeContext(ws.root, denyAllApprovals, {
      strictApprovals: true,
    });
    try {
      const proposal = await runTool(mustTool("propose_file_edit"), ctx, {
        path: "a.txt",
        newContent: "changed!\n",
      });
      expect(proposal.ok).toBe(true);
      if (!proposal.ok) return;
      const applied = await runTool(mustTool("apply_file_edit"), ctx, {
        proposalId: (proposal.data as { proposalId: string }).proposalId,
      });
      expect(applied.ok).toBe(false);
      if (!applied.ok) expect(applied.error.code).toBe("APPROVAL_DENIED");
      expect(await readFile(join(ws.root, "a.txt"), "utf8")).toBe(original);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("refuses to apply a stale proposal after the file changed", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "v1\n" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const proposal = await runTool(mustTool("propose_file_edit"), ctx, {
        path: "a.txt",
        newContent: "v2\n",
      });
      expect(proposal.ok).toBe(true);
      if (!proposal.ok) return;
      await writeFile(join(ws.root, "a.txt"), "user edit in between\n", "utf8");
      const applied = await runTool(mustTool("apply_file_edit"), ctx, {
        proposalId: (proposal.data as { proposalId: string }).proposalId,
      });
      expect(applied.ok).toBe(false);
      if (!applied.ok) expect(applied.error.code).toBe("STALE_PROPOSAL");
      expect(await readFile(join(ws.root, "a.txt"), "utf8")).toBe("user edit in between\n");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("rejects a replace whose oldText is not unique", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "same same\n" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const proposal = await runTool(mustTool("propose_file_edit"), ctx, {
        path: "a.txt",
        replace: { oldText: "same", newText: "diff" },
      });
      expect(proposal.ok).toBe(false);
      if (!proposal.ok) expect(proposal.error.code).toBe("INVALID_INPUT");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("audit trail", () => {
  it("records tool calls and approval decisions in SQLite", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "one\n" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      await runTool(mustTool("read_file"), ctx, { path: "a.txt" });
      const proposal = await runTool(mustTool("propose_file_edit"), ctx, {
        path: "a.txt",
        newContent: "two\n",
      });
      if (!proposal.ok) throw new Error("proposal failed");
      await runTool(mustTool("apply_file_edit"), ctx, {
        proposalId: (proposal.data as { proposalId: string }).proposalId,
      });
      const events = store.listAudit(ctx.sessionId);
      const kinds = events.map((e) => e.kind);
      expect(kinds).toContain("tool_call");
      expect(kinds).toContain("approval");
      const toolNames = events.filter((e) => e.kind === "tool_call").map((e) => e.tool);
      expect(toolNames).toContain("read_file");
      expect(toolNames).toContain("apply_file_edit");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("milestone 3 tools are implemented (replaces the M2 NOT_IMPLEMENTED check)", () => {
  it("run_command executes under approval and create_checkpoint creates a backup", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "x" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const rc = await runTool(mustTool("run_command"), ctx, {
        command: process.execPath,
        args: ["-e", "process.stdout.write('real execution')"],
      });
      expect(rc.ok).toBe(true);
      if (rc.ok) {
        const data = rc.data as { exitCode: number | null; stdout: string };
        expect(data.exitCode).toBe(0);
        expect(data.stdout).toBe("real execution");
      }
      const cp = await runTool(mustTool("create_checkpoint"), ctx, {});
      expect(cp.ok).toBe(true);
      if (cp.ok) {
        const data = cp.data as { kind: string; fileCount: number };
        expect(data.kind).toBe("backup"); // temp workspace is not a git repo
        expect(data.fileCount).toBe(1);
      }
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("git tools", () => {
  it("reports isRepo=false outside a repository", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "x" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const r = await runTool(mustTool("get_git_status"), ctx, {});
      expect(r.ok).toBe(true);
      if (r.ok) expect((r.data as { isRepo: boolean }).isRepo).toBe(false);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("sees a real repository, its branch, and a dirty file; diff shows the change", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "first\n" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      await exec("git", ["init", "-q", "-b", "main"], { cwd: ws.root });
      await exec("git", ["config", "user.email", "test@example.com"], { cwd: ws.root });
      await exec("git", ["config", "user.name", "Test"], { cwd: ws.root });
      await exec("git", ["add", "."], { cwd: ws.root });
      await exec("git", ["commit", "-q", "-m", "init"], { cwd: ws.root });
      await writeFile(join(ws.root, "a.txt"), "second\n", "utf8");

      const status = await runTool(mustTool("get_git_status"), ctx, {});
      expect(status.ok).toBe(true);
      if (status.ok) {
        const d = status.data as { isRepo: boolean; branch?: string; clean: boolean };
        expect(d.isRepo).toBe(true);
        expect(d.branch).toBe("main");
        expect(d.clean).toBe(false);
      }
      const diff = await runTool(mustTool("get_git_diff"), ctx, {});
      expect(diff.ok).toBe(true);
      if (diff.ok) expect((diff.data as { diff: string }).diff).toContain("+second");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});
