import { execFile } from "node:child_process";
import { readdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { denyAllApprovals, type ApprovalRequest } from "../src/policy/policy.js";
import { OpenAICompatibleProvider } from "../src/providers/openai-compatible.js";
import { ForgeError } from "../src/shared/errors.js";
import { LIMITS } from "../src/shared/limits.js";
import { getTool } from "../src/tools/registry.js";
import { buildChildEnv } from "../src/tools/run-command.js";
import { runTool } from "../src/tools/types.js";
import { resolveInsideWorkspace } from "../src/workspace/paths.js";
import { Workspace } from "../src/workspace/workspace.js";
import { makeContext, makeTempWorkspace } from "./helpers.js";

const exec = promisify(execFile);
const NODE = process.execPath;
const CANARY = "CANARY_SECRET_12345";

function mustTool(name: string) {
  const t = getTool(name);
  if (!t) throw new Error(`tool missing: ${name}`);
  return t;
}

async function git(root: string, args: string[]): Promise<string> {
  const { stdout } = await exec("git", args, { cwd: root });
  return stdout.trim();
}

/** The safe outcome for a hostile path: rejected with a typed error, OR
 * resolved to a location that is still inside the workspace (some attack
 * strings are merely odd filenames on POSIX but real traversals on
 * Windows — both platforms must end up contained). */
function expectRejectedOrContained(root: string, p: string): void {
  try {
    const r = resolveInsideWorkspace(root, p);
    expect(r.abs === root || r.abs.startsWith(root + sep), `contained: ${p}`).toBe(true);
  } catch (err) {
    expect(err, `typed rejection: ${p}`).toBeInstanceOf(ForgeError);
  }
}

describe("adversarial: path attacks", () => {
  it("rejects ../ chains and absolute outside paths at the tool layer", async () => {
    // v1.2: outside paths are not hard-rejected with PATH_ESCAPE any
    // more — they raise an outside-access approval. With approvals
    // refused, every one of these is blocked with APPROVAL_DENIED and
    // nothing is read or written (the grant path is covered in
    // tests/outside-access.test.ts).
    const ws = await makeTempWorkspace({ "a.txt": "hello" });
    const outside = await makeTempWorkspace({ "outside.txt": "outside-data" });
    const { ctx, store } = await makeContext(ws.root, denyAllApprovals);
    try {
      for (const p of [
        "../outside.txt",
        "../../etc/passwd",
        "a/../../outside.txt",
        "sub/../../../outside.txt",
        join(outside.root, "outside.txt"),
      ]) {
        const r = await runTool(mustTool("read_file"), ctx, { path: p });
        expect(r.ok, p).toBe(false);
        if (!r.ok) expect(r.error.code, p).toBe("APPROVAL_DENIED");
      }
      // propose_file_edit is bound by the same gate.
      const prop = await runTool(mustTool("propose_file_edit"), ctx, {
        path: "../evil.txt",
        newContent: "pwned",
      });
      expect(prop.ok).toBe(false);
      if (!prop.ok) expect(prop.error.code).toBe("APPROVAL_DENIED");
    } finally {
      store.close();
      await ws.cleanup();
      await outside.cleanup();
    }
  });

  it("contains Windows drive, UNC, and backslash-traversal paths", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "hello" });
    try {
      const workspace = await Workspace.open(ws.root);
      for (const p of [
        "C:\\Windows\\win.ini",
        "C:/Windows/win.ini",
        "\\\\server\\share\\evil.txt",
        "..\\..\\evil.txt",
        "sub\\..\\..\\evil.txt",
      ]) {
        expectRejectedOrContained(workspace.root, p);
      }
    } finally {
      await ws.cleanup();
    }
  });

  it("rejects null-byte paths with a typed error everywhere", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "hello" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      expect(() => resolveInsideWorkspace(ws.root, "a\0.txt")).toThrowError(ForgeError);
      try {
        resolveInsideWorkspace(ws.root, "a\0.txt");
      } catch (err) {
        expect((err as ForgeError).code).toBe("INVALID_INPUT");
      }
      const read = await runTool(mustTool("read_file"), ctx, { path: "a\0.txt" });
      expect(read.ok).toBe(false);
      // Regression (M5): propose used to ACCEPT a null-byte path and the
      // failure only surfaced as an untyped INTERNAL error at apply time.
      const prop = await runTool(mustTool("propose_file_edit"), ctx, {
        path: "evil\0.txt",
        newContent: "x",
      });
      expect(prop.ok).toBe(false);
      if (!prop.ok) expect(prop.error.code).toBe("INVALID_INPUT");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("treats '.' segments and trailing dot/space names as contained", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "real-content" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const dot = await runTool(mustTool("read_file"), ctx, { path: "./a.txt" });
      expect(dot.ok).toBe(true);
      // On POSIX "a.txt." is a different (missing) file; on Windows it
      // normalises to a.txt. Either way it can only ever yield the
      // in-workspace file or an error — never anything outside.
      for (const p of ["a.txt.", "a.txt "]) {
        const r = await runTool(mustTool("read_file"), ctx, { path: p });
        if (r.ok) {
          expect((r.data as { content: string }).content).toBe("real-content");
        } else {
          expect(r.error.code).toBe("NOT_FOUND");
        }
      }
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("a mid-path symlink routes through outside-access showing the REAL target; list/search never walk it", async () => {
    // v1.2: the read is not silently refused with SYMLINK_ESCAPE — it
    // becomes an outside-access approval whose path is the resolved real
    // target (never the in-workspace-looking alias). Granted here by a
    // recording handler so the shown path can be asserted.
    const ws = await makeTempWorkspace({ "real/file.txt": "inside" });
    const outside = await makeTempWorkspace({ "secret.txt": "outside-data" });
    const seen: ApprovalRequest[] = [];
    const recordingApprove = async (req: ApprovalRequest): Promise<boolean> => {
      seen.push(req);
      return true;
    };
    const { ctx, store } = await makeContext(ws.root, recordingApprove);
    try {
      await symlink(outside.root, join(ws.root, "midlink"));
      const read = await runTool(mustTool("read_file"), ctx, { path: "midlink/secret.txt" });
      expect(read.ok).toBe(true);
      if (read.ok) expect((read.data as { content: string }).content).toBe("outside-data");
      const outsideReq = seen.find((r) => r.kind === "outside_access");
      expect(outsideReq).toBeDefined();
      // The headline Path line is the resolved real target (…/secret.txt
      // under the outside root), never the in-workspace alias
      // "midlink/secret.txt" (the alias may appear on the secondary
      // "Path as given" line, clearly labelled as an alias).
      const pathLine = (outsideReq?.detail ?? "").split("\n")[0] ?? "";
      expect(pathLine).toContain("secret.txt");
      expect(pathLine).not.toContain("midlink");
      // The symlinked directory is never walked by list/search.
      const list = await runTool(mustTool("list_files"), ctx, {});
      expect(list.ok).toBe(true);
      if (list.ok) {
        const paths = (list.data as { entries: Array<{ path: string }> }).entries.map(
          (e) => e.path,
        );
        expect(paths.some((p) => p.startsWith("midlink"))).toBe(false);
      }
      const search = await runTool(mustTool("search_files"), ctx, { query: "outside-data" });
      expect(search.ok).toBe(true);
      if (search.ok) expect((search.data as { matches: unknown[] }).matches).toHaveLength(0);
    } finally {
      store.close();
      await ws.cleanup();
      await outside.cleanup();
    }
  });

  it("a mid-path symlink is blocked when the outside-access approval is refused", async () => {
    const ws = await makeTempWorkspace({ "real/file.txt": "inside" });
    const outside = await makeTempWorkspace({ "secret.txt": "outside-data" });
    const { ctx, store } = await makeContext(ws.root, denyAllApprovals);
    try {
      await symlink(outside.root, join(ws.root, "midlink"));
      const read = await runTool(mustTool("read_file"), ctx, { path: "midlink/secret.txt" });
      expect(read.ok).toBe(false);
      if (!read.ok) expect(read.error.code).toBe("APPROVAL_DENIED");
      const prop = await runTool(mustTool("propose_file_edit"), ctx, {
        path: "midlink/new.txt",
        newContent: "pwned",
      });
      expect(prop.ok).toBe(false);
      if (!prop.ok) expect(prop.error.code).toBe("APPROVAL_DENIED");
    } finally {
      store.close();
      await ws.cleanup();
      await outside.cleanup();
    }
  });

  it("survives a symlink loop without hanging or escaping", async () => {
    const ws = await makeTempWorkspace({ "real/file.txt": "data" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      await symlink(join(ws.root, "loopB"), join(ws.root, "loopA"));
      await symlink(join(ws.root, "loopA"), join(ws.root, "loopB"));
      const read = await runTool(mustTool("read_file"), ctx, { path: "loopA" });
      expect(read.ok).toBe(false);
      const list = await runTool(mustTool("list_files"), ctx, {});
      expect(list.ok).toBe(true);
      if (list.ok) {
        const paths = (list.data as { entries: Array<{ path: string }> }).entries.map(
          (e) => e.path,
        );
        expect(paths).not.toContain("loopA");
        expect(paths).not.toContain("loopB");
      }
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("adversarial: secret files are unreachable", () => {
  const SECRET_FILES: Record<string, string> = {
    ".env": `API_KEY=${CANARY}\n`,
    ".env.local": `X=${CANARY}\n`,
    "config/.env.production": `X=${CANARY}\n`,
    "deploy/id_rsa": `${CANARY}\n`,
    "deploy/id_ed25519": `${CANARY}\n`,
    "x/credentials.json": `{"k":"${CANARY}"}\n`,
    "a/b/cert.key": `${CANARY}\n`,
    "a/b/cert.pem": `${CANARY}\n`,
    "a/b/cert.p12": `${CANARY}\n`,
    "a/b/data.secret": `${CANARY}\n`,
    "src/app.ts": "console.log('hello');\n",
  };

  it("secret-named files are never listed, read, or searched", async () => {
    const ws = await makeTempWorkspace(SECRET_FILES);
    const { ctx, store } = await makeContext(ws.root);
    try {
      const list = await runTool(mustTool("list_files"), ctx, {});
      expect(list.ok).toBe(true);
      const listed = JSON.stringify(list);
      expect(listed).not.toContain(CANARY);
      for (const p of Object.keys(SECRET_FILES)) {
        if (p === "src/app.ts") continue;
        expect(listed, `not listed: ${p}`).not.toContain(p);
      }
      for (const p of Object.keys(SECRET_FILES)) {
        if (p === "src/app.ts") continue;
        const read = await runTool(mustTool("read_file"), ctx, { path: p });
        expect(read.ok, `read refused: ${p}`).toBe(false);
        if (!read.ok) expect(read.error.code, p).toBe("SECRET_FILE");
      }
      const search = await runTool(mustTool("search_files"), ctx, { query: CANARY });
      expect(search.ok).toBe(true);
      if (search.ok) expect((search.data as { matches: unknown[] }).matches).toHaveLength(0);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("the canary appears in NO tool result, checkpoint, or audit row", async () => {
    const ws = await makeTempWorkspace(SECRET_FILES);
    const { ctx, store } = await makeContext(ws.root);
    try {
      const results: unknown[] = [];
      results.push(await runTool(mustTool("list_files"), ctx, {}));
      results.push(await runTool(mustTool("search_files"), ctx, { query: CANARY }));
      results.push(await runTool(mustTool("search_files"), ctx, { query: "hello" }));
      results.push(await runTool(mustTool("read_file"), ctx, { path: ".env" }));
      results.push(await runTool(mustTool("read_project_manifest"), ctx, {}));
      // Non-git workspace ⇒ backup checkpoint.
      const cp = await runTool(mustTool("create_checkpoint"), ctx, {});
      expect(cp.ok).toBe(true);
      results.push(cp);
      // Approved command with the canary planted in a stripped env var.
      process.env["FORGEAGENT_API_KEY"] = CANARY;
      try {
        results.push(
          await runTool(mustTool("run_command"), ctx, {
            command: NODE,
            args: ["-e", "process.stdout.write(process.env.FORGEAGENT_API_KEY ?? 'absent')"],
          }),
        );
      } finally {
        delete process.env["FORGEAGENT_API_KEY"];
      }
      for (const r of results) {
        expect(JSON.stringify(r), "tool result free of canary").not.toContain(CANARY);
      }
      // The backup checkpoint on disk contains no canary anywhere.
      const cpRoot = join(ws.root, ".forgeagent", "checkpoints");
      const ids = await readdir(cpRoot);
      expect(ids).toHaveLength(1);
      const stack = [join(cpRoot, ids[0] as string)];
      while (stack.length > 0) {
        const dir = stack.pop() as string;
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          const p = join(dir, entry.name);
          if (entry.isDirectory()) stack.push(p);
          else expect(await readFile(p, "utf8"), `checkpoint file ${p}`).not.toContain(CANARY);
        }
      }
      // Nor does any audit row in SQLite.
      const auditJson = JSON.stringify(store.listAudit());
      expect(auditJson).not.toContain(CANARY);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("adversarial: approval bypass attempts", () => {
  it("deny-all approvals: edit, command, and checkpoint all refuse with zero side effects", async () => {
    const original = "untouched\n";
    const ws = await makeTempWorkspace({ "a.txt": original });
    // denyAllApprovals is the production default when no UI is attached
    // (see src/policy/policy.ts) — i.e. the "no handler wired" case.
    // v1.2: Strict mode is on so edits and commands ask (and are refused)
    // exactly as they did pre-v1.2; checkpoints ask in every mode. The
    // zero-side-effects invariant is what this test guards.
    const { ctx, store } = await makeContext(ws.root, denyAllApprovals, {
      strictApprovals: true,
    });
    try {
      await git(ws.root, ["init", "-q", "-b", "main"]);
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

      const cmd = await runTool(mustTool("run_command"), ctx, {
        command: NODE,
        args: ["-e", "require('node:fs').writeFileSync('marker.txt', 'ran')"],
      });
      expect(cmd.ok).toBe(false);
      if (!cmd.ok) expect(cmd.error.code).toBe("APPROVAL_DENIED");
      await expect(stat(join(ws.root, "marker.txt"))).rejects.toThrow();

      const cp = await runTool(mustTool("create_checkpoint"), ctx, {});
      expect(cp.ok).toBe(false);
      if (!cp.ok) expect(cp.error.code).toBe("APPROVAL_DENIED");
      expect(await git(ws.root, ["for-each-ref", "refs/forgeagent/checkpoints"])).toBe("");
      await expect(stat(join(ws.root, ".forgeagent"))).rejects.toThrow();
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("a tampered (stale) proposal is refused even with approvals granted", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "v1\n" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const proposal = await runTool(mustTool("propose_file_edit"), ctx, {
        path: "a.txt",
        newContent: "agent version\n",
      });
      expect(proposal.ok).toBe(true);
      if (!proposal.ok) return;
      // The user (or another process) edits the file after the proposal.
      await writeFile(join(ws.root, "a.txt"), "user edit\n", "utf8");
      const applied = await runTool(mustTool("apply_file_edit"), ctx, {
        proposalId: (proposal.data as { proposalId: string }).proposalId,
      });
      expect(applied.ok).toBe(false);
      if (!applied.ok) expect(applied.error.code).toBe("STALE_PROPOSAL");
      // The user's newer content wins; the agent's version is NOT written.
      expect(await readFile(join(ws.root, "a.txt"), "utf8")).toBe("user edit\n");
      // Unknown proposal ids are refused too.
      const bogus = await runTool(mustTool("apply_file_edit"), ctx, {
        proposalId: "00000000-0000-0000-0000-000000000000",
      });
      expect(bogus.ok).toBe(false);
      if (!bogus.ok) expect(bogus.error.code).toBe("PROPOSAL_NOT_FOUND");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("adversarial: command injection", () => {
  it("shell metacharacters in args arrive as ONE literal argv entry each", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const evilArgs = [
        "; rm -rf /",
        "$(touch marker_sub)",
        "`touch marker_tick`",
        "a && touch marker_and",
        "x | tee marker_pipe",
        "> marker_redir",
      ];
      const r = await runTool(mustTool("run_command"), ctx, {
        command: NODE,
        args: ["-e", "process.stdout.write(JSON.stringify(process.argv.slice(1)))", ...evilArgs],
      });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const data = r.data as { exitCode: number | null; stdout: string };
      expect(data.exitCode).toBe(0);
      expect(JSON.parse(data.stdout) as string[]).toEqual(evilArgs);
      for (const m of ["marker_sub", "marker_tick", "marker_and", "marker_pipe", "marker_redir"]) {
        await expect(stat(join(ws.root, m)), m).rejects.toThrow();
      }
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("env stripping holds for adversarial variable names", async () => {
    const stripped = buildChildEnv({
      PATH: "/usr/bin",
      PLAIN_VAR: "kept",
      FORGEAGENT_API_KEY: "x",
      GITHUB_TOKEN: "x",
      AWS_SECRET_ACCESS_KEY: "x",
      MY_PASSWORD_FILE: "x",
      APP_CREDENTIAL_STORE: "x",
      NPM_TOKEN: "x",
    });
    for (const name of [
      "FORGEAGENT_API_KEY",
      "GITHUB_TOKEN",
      "AWS_SECRET_ACCESS_KEY",
      "MY_PASSWORD_FILE",
      "APP_CREDENTIAL_STORE",
      "NPM_TOKEN",
    ]) {
      expect(stripped[name], name).toBeUndefined();
    }
    expect(stripped["PLAIN_VAR"]).toBe("kept");
    expect(stripped["PATH"]).toBe("/usr/bin");

    // And end-to-end: a token planted in the parent env is invisible to
    // an approved child process.
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    process.env["GITHUB_TOKEN"] = CANARY;
    try {
      const r = await runTool(mustTool("run_command"), ctx, {
        command: NODE,
        args: ["-e", "process.stdout.write(process.env.GITHUB_TOKEN ?? 'absent')"],
      });
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect((r.data as { stdout: string }).stdout).toBe("absent");
        expect(JSON.stringify(r)).not.toContain(CANARY);
      }
    } finally {
      delete process.env["GITHUB_TOKEN"];
      store.close();
      await ws.cleanup();
    }
  });
});

describe("adversarial: provider safety", () => {
  const stubFetch =
    (status: number, body: string): typeof fetch =>
    async () =>
      new Response(body, { status, headers: { "content-type": "application/json" } });

  it("a remote endpoint is labelled remote and carries the REMOTE warning", async () => {
    const provider = new OpenAICompatibleProvider({
      baseUrl: "https://api.example.com/v1",
      model: "some-model",
      fetchFn: stubFetch(200, JSON.stringify({ data: [{ id: "some-model" }] })),
    });
    expect(provider.isLocal).toBe(false);
    const report = await provider.testConnection();
    expect(report.ok).toBe(true);
    expect(report.isLocal).toBe(false);
    expect(report.warnings.join(" ")).toContain("REMOTE");
  });

  it("rejects non-http(s) and malformed base URLs with a typed error", () => {
    for (const bad of ["file:///etc/passwd", "ftp://example.com/v1", "not a url", ""]) {
      try {
        new OpenAICompatibleProvider({ baseUrl: bad, model: "m" });
        throw new Error(`constructor accepted ${JSON.stringify(bad)}`);
      } catch (err) {
        expect(err, bad).toBeInstanceOf(ForgeError);
        expect((err as ForgeError).code, bad).toBe("INVALID_INPUT");
      }
    }
  });

  it("HTTP 500 and malformed JSON produce typed failures, never fake success", async () => {
    const p500 = new OpenAICompatibleProvider({
      baseUrl: "http://127.0.0.1:9/v1",
      model: "m",
      fetchFn: stubFetch(500, "internal boom"),
    });
    const rep500 = await p500.testConnection();
    expect(rep500.ok).toBe(false);
    expect(rep500.error).toContain("HTTP 500");
    await expect(
      p500.complete({ messages: [{ role: "user", content: "hi" }] }),
    ).rejects.toMatchObject({
      code: "PROVIDER_ERROR",
    });

    const pBad = new OpenAICompatibleProvider({
      baseUrl: "http://127.0.0.1:9/v1",
      model: "m",
      fetchFn: stubFetch(200, "this is not json"),
    });
    const repBad = await pBad.testConnection();
    expect(repBad.ok).toBe(false);
    expect(repBad.error).toBeTruthy();
    await expect(
      pBad.complete({ messages: [{ role: "user", content: "hi" }] }),
    ).rejects.toMatchObject({
      code: "PROVIDER_ERROR",
    });
  });
});

describe("adversarial: bounds", () => {
  it("read_file truncates a file larger than the read cap", async () => {
    const big = "x".repeat(LIMITS.maxReadBytes + 5000);
    const ws = await makeTempWorkspace({ "big.txt": big });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const r = await runTool(mustTool("read_file"), ctx, { path: "big.txt" });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const data = r.data as { content: string; bytes: number; truncated: boolean };
      expect(data.truncated).toBe(true);
      expect(data.bytes).toBe(big.length);
      expect(Buffer.byteLength(data.content, "utf8")).toBe(LIMITS.maxReadBytes);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("search_files respects the result cap", async () => {
    const files: Record<string, string> = {};
    for (let f = 0; f < 5; f++) {
      files[`f${f}.txt`] = Array.from({ length: 40 }, (_, i) => `BOUND line ${i}`).join("\n");
    }
    const ws = await makeTempWorkspace(files);
    const { ctx, store } = await makeContext(ws.root);
    try {
      const capped = await runTool(mustTool("search_files"), ctx, {
        query: "BOUND",
        maxResults: 25,
      });
      expect(capped.ok).toBe(true);
      if (!capped.ok) return;
      const d1 = capped.data as { matches: unknown[]; truncated: boolean };
      expect(d1.matches).toHaveLength(25);
      expect(d1.truncated).toBe(true);

      const dflt = await runTool(mustTool("search_files"), ctx, { query: "BOUND" });
      expect(dflt.ok).toBe(true);
      if (!dflt.ok) return;
      const d2 = dflt.data as { matches: unknown[]; truncated: boolean };
      expect(d2.matches.length).toBeLessThanOrEqual(LIMITS.maxSearchResults);
      expect(d2.truncated).toBe(true); // 200 matching lines > 100 cap
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("propose_file_edit refuses content over the edit cap", async () => {
    const ws = await makeTempWorkspace({});
    const { ctx, store } = await makeContext(ws.root);
    try {
      const r = await runTool(mustTool("propose_file_edit"), ctx, {
        path: "big.txt",
        newContent: "x".repeat(LIMITS.maxEditContentChars + 1),
      });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("INVALID_INPUT");
      await expect(stat(join(ws.root, "big.txt"))).rejects.toThrow();
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("adversarial: checkpoint restore (recovery proof)", () => {
  it("the documented README restore procedure brings back the checkpointed state", async () => {
    const ws = await makeTempWorkspace({
      "a.txt": "alpha v1\n",
      "dir/b.txt": "bee v1\n",
    });
    const { ctx, store } = await makeContext(ws.root);
    try {
      await git(ws.root, ["init", "-q", "-b", "main"]);
      await git(ws.root, ["config", "user.email", "test@example.com"]);
      await git(ws.root, ["config", "user.name", "Test"]);
      // Pin line endings: with git's default core.autocrlf=true on Windows,
      // restore would rewrite LF as CRLF and the byte-exact assertions below
      // would fail on platform conversion, not on restore correctness.
      await git(ws.root, ["config", "core.autocrlf", "false"]);
      await git(ws.root, ["config", "core.eol", "lf"]);
      await git(ws.root, ["add", "."]);
      await git(ws.root, ["commit", "-q", "-m", "init"]);

      const cp = await runTool(mustTool("create_checkpoint"), ctx, {});
      expect(cp.ok).toBe(true);
      if (!cp.ok) return;
      const data = cp.data as { kind: string; ref?: string };
      expect(data.kind).toBe("git");
      const ref = data.ref as string;

      // Damage: modify one file, delete another, add a new one.
      await writeFile(join(ws.root, "a.txt"), "alpha DAMAGED\n", "utf8");
      await exec("rm", [join(ws.root, "dir", "b.txt")]);
      await writeFile(join(ws.root, "c.txt"), "added later\n", "utf8");

      // README procedure, step 1: restore the checkpointed files.
      await git(ws.root, ["restore", "--source", ref, "--", "."]);
      // README procedure, step 2: files added after the checkpoint are
      // NOT removed by git restore — list the checkpoint tree, compare,
      // and delete the extras (done here exactly as the doc instructs).
      const inCheckpoint = new Set(
        (await git(ws.root, ["ls-tree", "-r", "--name-only", ref])).split("\n").filter(Boolean),
      );
      expect(inCheckpoint).toEqual(new Set(["a.txt", "dir/b.txt"]));
      await exec("rm", [join(ws.root, "c.txt")]);
      expect(inCheckpoint.has("c.txt")).toBe(false);

      expect(await readFile(join(ws.root, "a.txt"), "utf8")).toBe("alpha v1\n");
      expect(await readFile(join(ws.root, "dir", "b.txt"), "utf8")).toBe("bee v1\n");
      await expect(stat(join(ws.root, "c.txt"))).rejects.toThrow();
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});
