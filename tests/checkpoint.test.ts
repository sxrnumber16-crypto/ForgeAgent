import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { denyAllApprovals } from "../src/policy/policy.js";
import { getTool } from "../src/tools/registry.js";
import type { CheckpointData } from "../src/tools/create-checkpoint.js";
import { runTool } from "../src/tools/types.js";
import { makeContext, makeTempWorkspace, type TempWorkspace } from "./helpers.js";

const exec = promisify(execFile);

function mustTool(name: string) {
  const t = getTool(name);
  if (!t) throw new Error(`tool missing: ${name}`);
  return t;
}

async function git(root: string, args: string[]): Promise<string> {
  const { stdout } = await exec("git", args, { cwd: root });
  return stdout.trim();
}

async function initRepo(ws: TempWorkspace): Promise<void> {
  await git(ws.root, ["init", "-q", "-b", "main"]);
  await git(ws.root, ["config", "user.email", "test@example.com"]);
  await git(ws.root, ["config", "user.name", "Test"]);
  await git(ws.root, ["add", "."]);
  await git(ws.root, ["commit", "-q", "-m", "init"]);
}

describe("create_checkpoint (git workspace)", () => {
  it("creates a ref without touching HEAD, branch, index, or working tree; secrets excluded", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "v1\n", "b.txt": "bee\n" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      await initRepo(ws);
      // Uncommitted change + an untracked secret file.
      await writeFile(join(ws.root, "a.txt"), "v2 uncommitted\n", "utf8");
      await writeFile(join(ws.root, ".env"), "TOPSECRET=1\n", "utf8");
      const headBefore = await git(ws.root, ["rev-parse", "HEAD"]);
      const branchBefore = await git(ws.root, ["branch", "--show-current"]);
      const statusBefore = await git(ws.root, ["status", "--porcelain"]);

      const r = await runTool(mustTool("create_checkpoint"), ctx, {});
      expect(r.ok).toBe(true);
      if (!r.ok) throw new Error("checkpoint failed");
      const data = r.data as CheckpointData;
      expect(data.kind).toBe("git");
      if (data.kind !== "git") throw new Error("expected git checkpoint");
      expect(data.fileCount).toBe(2);
      expect(data.ref).toBe(`refs/forgeagent/checkpoints/${data.id}`);

      // The ref exists and points at the returned commit.
      await expect(git(ws.root, ["rev-parse", "--verify", data.ref])).resolves.toBe(data.commit);
      // The tree contains the current file contents but NOT the secret.
      const tree = await git(ws.root, ["ls-tree", "-r", "--name-only", data.ref]);
      expect(tree.split("\n")).toContain("a.txt");
      expect(tree.split("\n")).toContain("b.txt");
      expect(tree).not.toContain(".env");
      await expect(git(ws.root, ["show", `${data.ref}:a.txt`])).resolves.toBe("v2 uncommitted");
      // HEAD, branch, and working-tree status are exactly as before.
      await expect(git(ws.root, ["rev-parse", "HEAD"])).resolves.toBe(headBefore);
      await expect(git(ws.root, ["branch", "--show-current"])).resolves.toBe(branchBefore);
      await expect(git(ws.root, ["status", "--porcelain"])).resolves.toBe(statusBefore);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("denied approval ⇒ no ref is created", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "v1\n" });
    const { ctx, store } = await makeContext(ws.root, denyAllApprovals);
    try {
      await initRepo(ws);
      const r = await runTool(mustTool("create_checkpoint"), ctx, {});
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("APPROVAL_DENIED");
      const refs = await git(ws.root, ["for-each-ref", "refs/forgeagent/checkpoints"]);
      expect(refs).toBe("");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("create_checkpoint (non-git workspace)", () => {
  it("backs up files with a hash manifest, excluding secrets", async () => {
    const ws = await makeTempWorkspace({
      "a.txt": "alpha\n",
      "sub/c.txt": "gamma\n",
      ".env": "TOPSECRET=1\n",
    });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const r = await runTool(mustTool("create_checkpoint"), ctx, {});
      expect(r.ok).toBe(true);
      if (!r.ok) throw new Error("checkpoint failed");
      const data = r.data as CheckpointData;
      expect(data.kind).toBe("backup");
      if (data.kind !== "backup") throw new Error("expected backup checkpoint");
      expect(data.id).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(data.fileCount).toBe(2);
      expect(data.location).toBe(`.forgeagent/checkpoints/${data.id}`);

      const base = join(ws.root, ".forgeagent", "checkpoints", data.id);
      await expect(readFile(join(base, "files", "a.txt"), "utf8")).resolves.toBe("alpha\n");
      await expect(readFile(join(base, "files", "sub", "c.txt"), "utf8")).resolves.toBe("gamma\n");
      await expect(stat(join(base, "files", ".env"))).rejects.toThrow();

      const manifest = JSON.parse(await readFile(join(base, "manifest.json"), "utf8")) as {
        id: string;
        files: Array<{ path: string; bytes: number; sha256: string }>;
      };
      expect(manifest.id).toBe(data.id);
      const a = manifest.files.find((f) => f.path === "a.txt");
      expect(a?.sha256).toBe(createHash("sha256").update("alpha\n", "utf8").digest("hex"));
      expect(a?.bytes).toBe(6);
      expect(manifest.files.map((f) => f.path)).not.toContain(".env");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});
