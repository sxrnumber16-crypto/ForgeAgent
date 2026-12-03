import { execFile } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import {
  createAutoCheckpoint,
  latestAutoCheckpoint,
  pruneAutoCheckpoints,
  restoreCheckpoint,
} from "../src/agent-core/checkpoints.js";
import { buildSessionExport } from "../src/agent-core/export.js";
import { DesktopCore } from "../src/desktop/handlers.js";
import { NotificationGate, shouldNotify } from "../src/desktop/notifications.js";
import { createWorktreeCopy } from "../src/git/worktree.js";
import type { ForgeConfig } from "../src/shared/config.js";
import { LIMITS } from "../src/shared/limits.js";
import { ForgeStore } from "../src/storage/db.js";
import { makeTempWorkspace, type TempWorkspace } from "./helpers.js";

const exec = promisify(execFile);

async function git(root: string, args: string[]): Promise<string> {
  const { stdout } = await exec("git", args, { cwd: root });
  return stdout.trim();
}

async function initRepo(ws: TempWorkspace): Promise<void> {
  await git(ws.root, ["init", "-q", "-b", "main"]);
  await git(ws.root, ["config", "user.email", "test@example.com"]);
  await git(ws.root, ["config", "user.name", "Test"]);
  // Pin line endings: with git's default core.autocrlf=true on Windows,
  // a worktree checkout rewrites LF as CRLF and the byte-exact content
  // assertions below would fail on platform conversion, not on the
  // worktree behaviour under test (same pin as adversarial.test.ts).
  await git(ws.root, ["config", "core.autocrlf", "false"]);
  await git(ws.root, ["config", "core.eol", "lf"]);
  await git(ws.root, ["add", "."]);
  await git(ws.root, ["commit", "-q", "-m", "init"]);
}

function baseConfig(): ForgeConfig {
  return {
    provider: { baseUrl: "http://127.0.0.1:9/v1", model: "stub-model", timeoutMs: 5000 },
    dbPath: ":memory:",
    maxAgentIterations: 2,
  };
}

describe("v1.6 auto-checkpoints (backup workspace)", () => {
  it("creates a labelled auto-checkpoint without any approval handler involved", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "v1\n" });
    const store = new ForgeStore(":memory:");
    try {
      const workspace = (await import("../src/workspace/workspace.js")).Workspace;
      const w = await workspace.open(ws.root);
      const sessionId = store.createSession(ws.root, "test");
      const record = await createAutoCheckpoint({ workspace: w, store, sessionId }, 1);
      expect(record.auto).toBe(true);
      expect(record.label).toBe(`auto/${sessionId}/1`);
      expect(record.kind).toBe("backup");
      expect(latestAutoCheckpoint(store, sessionId)?.id).toBe(record.id);
      // The snapshot really holds the pre-turn content.
      await writeFile(join(ws.root, "a.txt"), "v2 changed\n", "utf8");
      const { filesRestored } = await restoreCheckpoint(w, record);
      expect(filesRestored).toBe(1);
      await expect(readFile(join(ws.root, "a.txt"), "utf8")).resolves.toBe("v1\n");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("prunes to the newest 20 auto-checkpoints per workspace, deleting old snapshots", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "v1\n" });
    const store = new ForgeStore(":memory:");
    try {
      const { Workspace } = await import("../src/workspace/workspace.js");
      const w = await Workspace.open(ws.root);
      const sessionId = store.createSession(ws.root, "test");
      const total = LIMITS.maxAutoCheckpointsPerWorkspace + 3;
      let firstId = "";
      for (let turn = 1; turn <= total; turn++) {
        const rec = await createAutoCheckpoint({ workspace: w, store, sessionId }, turn);
        if (turn === 1) firstId = rec.id;
      }
      const kept = store.listCheckpoints({ workspaceRoot: ws.root, autoOnly: true });
      expect(kept).toHaveLength(LIMITS.maxAutoCheckpointsPerWorkspace);
      expect(kept.map((k) => k.id)).not.toContain(firstId);
      // The pruned snapshot folder is gone from disk too.
      await expect(stat(join(ws.root, ".forgeagent", "checkpoints", firstId))).rejects.toThrow();
      // Pruning again is a no-op.
      await expect(pruneAutoCheckpoints({ workspace: w, store })).resolves.toBe(0);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("v1.6 undo restore round-trip (git workspace)", () => {
  it("reverts edits, deletes files created after the checkpoint, and restores deleted files", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "alpha\n", "gone.txt": "here\n" });
    const store = new ForgeStore(":memory:");
    try {
      await initRepo(ws);
      const { Workspace } = await import("../src/workspace/workspace.js");
      const w = await Workspace.open(ws.root);
      const sessionId = store.createSession(ws.root, "test");
      const record = await createAutoCheckpoint({ workspace: w, store, sessionId }, 1);
      expect(record.kind).toBe("git");
      // The "turn": edit one file, delete one, create one.
      await writeFile(join(ws.root, "a.txt"), "alpha EDITED\n", "utf8");
      await writeFile(join(ws.root, "new.txt"), "brand new\n", "utf8");
      const { rm } = await import("node:fs/promises");
      await rm(join(ws.root, "gone.txt"));
      const { filesRestored } = await restoreCheckpoint(w, record);
      expect(filesRestored).toBe(2);
      await expect(readFile(join(ws.root, "a.txt"), "utf8")).resolves.toBe("alpha\n");
      await expect(readFile(join(ws.root, "gone.txt"), "utf8")).resolves.toBe("here\n");
      await expect(stat(join(ws.root, "new.txt"))).rejects.toThrow();
      // HEAD/branch untouched by the restore.
      await expect(git(ws.root, ["branch", "--show-current"])).resolves.toBe("main");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("never touches secret files: a .env created after the checkpoint survives a restore", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "alpha\n" });
    const store = new ForgeStore(":memory:");
    try {
      const { Workspace } = await import("../src/workspace/workspace.js");
      const w = await Workspace.open(ws.root);
      const sessionId = store.createSession(ws.root, "test");
      const record = await createAutoCheckpoint({ workspace: w, store, sessionId }, 1);
      await writeFile(join(ws.root, ".env"), "SECRET=1\n", "utf8");
      await restoreCheckpoint(w, record);
      await expect(readFile(join(ws.root, ".env"), "utf8")).resolves.toBe("SECRET=1\n");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("v1.6 DesktopCore undo + auto-checkpoint integration", () => {
  it("undoLastTurn refuses when no auto-checkpoint exists", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "x\n" });
    const store = new ForgeStore(":memory:");
    const core = new DesktopCore({ store, baseConfig: baseConfig() });
    try {
      await core.openWorkspace({ path: ws.root });
      await expect(core.undoLastTurn()).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(core.undoState().available).toBe(false);
    } finally {
      core.shutdown();
      store.close();
      await ws.cleanup();
    }
  });

  it("a Build-mode run creates an auto-checkpoint first; undo restores + consumes it and appends the note", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "before\n" });
    const store = new ForgeStore(":memory:");
    const notes: string[] = [];
    const core = new DesktopCore({
      store,
      baseConfig: baseConfig(),
      notify: (req) => notes.push(req.kind),
    });
    try {
      const info = await core.openWorkspace({ path: ws.root });
      const sessionId = info.sessionId as string;
      expect(sessionId).toBeTruthy();
      // The provider is unreachable (127.0.0.1:9): the run ends as a
      // provider error, but the auto-checkpoint is taken BEFORE it.
      const done = new Promise<void>((resolve) => {
        core.setEmitter((channel) => {
          if (channel === "agent:done") resolve();
        });
      });
      core.runAgent({ task: "change a.txt" });
      await done;
      expect(core.undoState().available).toBe(true);
      expect(core.undoState().label).toBe(`auto/${sessionId}/1`);
      // Simulate the turn's edit, then undo (the renderer only calls
      // this after the user's confirmation-card click).
      await writeFile(join(ws.root, "a.txt"), "after\n", "utf8");
      const undo = await core.undoLastTurn();
      expect(undo.filesRestored).toBe(1);
      await expect(readFile(join(ws.root, "a.txt"), "utf8")).resolves.toBe("before\n");
      // The checkpoint is consumed: a second undo has nothing to target.
      expect(core.undoState().available).toBe(false);
      await expect(core.undoLastTurn()).rejects.toMatchObject({ code: "NOT_FOUND" });
      // The conversation note was appended + persisted.
      const stored = store.loadSessionMessages(sessionId) ?? [];
      expect(stored.some((m) => m.content.includes("Undid the last turn"))).toBe(true);
      // The completed (failed-provider) run fired the notification sink.
      expect(notes).toContain("run_complete");
    } finally {
      core.shutdown();
      store.close();
      await ws.cleanup();
    }
  });

  it("newSession starts a distinct session in the same workspace", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "x\n" });
    const store = new ForgeStore(":memory:");
    const core = new DesktopCore({ store, baseConfig: baseConfig() });
    try {
      const info = await core.openWorkspace({ path: ws.root });
      const second = core.newSession();
      expect(second.sessionId).not.toBe(info.sessionId);
      expect(core.workspaceInfo()?.sessionId).toBe(second.sessionId);
    } finally {
      core.shutdown();
      store.close();
      await ws.cleanup();
    }
  });
});

describe("v1.6 worktrees", () => {
  it("creates a sibling worktree on a forge/<slug> branch, recorded in recents", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "alpha\n" });
    const store = new ForgeStore(":memory:");
    const core = new DesktopCore({ store, baseConfig: baseConfig() });
    try {
      await initRepo(ws);
      await core.openWorkspace({ path: ws.root });
      const data = await core.createWorktree();
      expect(data.branch).toBe("forge/main");
      expect(data.root).toBe(join(dirname(ws.root), `${basename(ws.root)}-wt-main`));
      await expect(readFile(join(data.root, "a.txt"), "utf8")).resolves.toBe("alpha\n");
      await expect(git(data.root, ["branch", "--show-current"])).resolves.toBe("forge/main");
      // Recorded as its own project in recents.
      expect(core.listRecents().map((r) => r.root)).toContain(data.root);
      const { rm } = await import("node:fs/promises");
      await git(ws.root, ["worktree", "remove", "--force", data.root]).catch(() => undefined);
      await rm(data.root, { recursive: true, force: true });
    } finally {
      core.shutdown();
      store.close();
      await ws.cleanup();
    }
  });

  it("refuses a non-git workspace with an honest typed error", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "alpha\n" });
    try {
      await expect(createWorktreeCopy(ws.root)).rejects.toMatchObject({
        code: "WORKSPACE_ERROR",
      });
      await expect(createWorktreeCopy(ws.root)).rejects.toThrow(/not inside one/);
    } finally {
      await ws.cleanup();
    }
  });

  it("surfaces git's own error when the branch already exists", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "alpha\n" });
    try {
      await initRepo(ws);
      await git(ws.root, ["branch", "forge/main"]);
      await expect(createWorktreeCopy(ws.root)).rejects.toMatchObject({ code: "GIT_ERROR" });
    } finally {
      await ws.cleanup();
    }
  });
});

describe("v1.6 session export", () => {
  function seedStore(): { store: ForgeStore; sessionId: string } {
    const store = new ForgeStore(":memory:");
    const sessionId = store.createSession("/tmp/proj", "desktop");
    store.saveSessionMessages(sessionId, [
      { role: "user", content: "Fix the login bug" },
      { role: "assistant", content: "Fixed it in auth.ts and ran the tests." },
      { role: "tool", content: '{"ok":true}', name: "read_file" },
    ]);
    store.recordAudit({
      sessionId,
      kind: "tool_call",
      tool: "read_file",
      summary: "read auth.ts",
      ok: true,
    });
    store.recordAudit({
      sessionId,
      kind: "tool_call",
      tool: "read_file",
      summary: "read auth.ts again",
      ok: false,
    });
    store.recordAudit({
      sessionId,
      kind: "tool_call",
      tool: "run_command",
      summary: "npm test",
      ok: true,
    });
    return { store, sessionId };
  }

  it("Markdown export carries the conversation and the tool summary", () => {
    const { store, sessionId } = seedStore();
    try {
      const out = buildSessionExport(store, sessionId, "markdown");
      expect(out.filename).toMatch(/\.md$/);
      expect(out.content).toContain("Fix the login bug");
      expect(out.content).toContain("Fixed it in auth.ts");
      expect(out.content).toContain("## Tool summary");
      expect(out.content).toContain("| read_file | 2 | 1 | 1 |");
      expect(out.content).toContain("| run_command | 1 | 1 | 0 |");
    } finally {
      store.close();
    }
  });

  it("JSON export has the documented shape", () => {
    const { store, sessionId } = seedStore();
    try {
      const out = buildSessionExport(store, sessionId, "json");
      expect(out.filename).toMatch(/\.json$/);
      const doc = JSON.parse(out.content) as {
        app: string;
        exportVersion: number;
        session: { id: string; workspaceRoot: string };
        messages: Array<{ role: string; content: string }>;
        toolSummary: Array<{ name: string; calls: number }>;
      };
      expect(doc.app).toBe("ForgeAgent");
      expect(doc.exportVersion).toBe(1);
      expect(doc.session.id).toBe(sessionId);
      expect(doc.session.workspaceRoot).toBe("/tmp/proj");
      expect(doc.messages.map((m) => m.role)).toEqual(["user", "assistant", "tool"]);
      expect(doc.toolSummary.find((t) => t.name === "read_file")?.calls).toBe(2);
    } finally {
      store.close();
    }
  });

  it("exporting an unknown session is a typed NOT_FOUND; the handler validates format", async () => {
    const { store } = seedStore();
    const core = new DesktopCore({ store, baseConfig: baseConfig() });
    try {
      expect(() => buildSessionExport(store, "no-such-id", "json")).toThrow(/No stored session/);
      expect(() => core.exportSession({ id: "x", format: "pdf" })).toThrow(/format must be/);
    } finally {
      core.shutdown();
      store.close();
    }
  });
});

describe("v1.6 notifications", () => {
  it("shouldNotify: only when enabled AND the window is unfocused", () => {
    expect(shouldNotify(true, false)).toBe(true);
    expect(shouldNotify(true, true)).toBe(false);
    expect(shouldNotify(false, false)).toBe(false);
    expect(shouldNotify(false, true)).toBe(false);
  });

  it("the gate shows via the injected (mocked) Notification and clicking focuses the window", () => {
    const shown: string[] = [];
    let focused = true;
    let focusCalls = 0;
    const holder: { click: (() => void) | null } = { click: null };
    const gate = new NotificationGate({
      isEnabled: () => true,
      isFocused: () => focused,
      show: (req, onClick) => {
        shown.push(req.kind);
        holder.click = onClick;
      },
      focusWindow: () => {
        focusCalls++;
      },
    });
    // Focused: suppressed.
    expect(gate.notify({ kind: "run_complete", title: "t", body: "b" })).toBe(false);
    expect(shown).toEqual([]);
    // Unfocused: shown; clicking focuses.
    focused = false;
    expect(gate.notify({ kind: "approval_requested", title: "t", body: "b" })).toBe(true);
    expect(shown).toEqual(["approval_requested"]);
    holder.click?.();
    expect(focusCalls).toBe(1);
  });

  it("the core fires the sink for approvals only when an emitter is attached, and the toggle suppresses it", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "x\n" });
    const store = new ForgeStore(":memory:");
    const kinds: string[] = [];
    const core = new DesktopCore({
      store,
      baseConfig: baseConfig(),
      notify: (req) => kinds.push(req.kind),
    });
    try {
      await core.openWorkspace({ path: ws.root });
      core.setEmitter(() => undefined);
      const pending = core.broker.handler({
        tool: "run_command",
        summary: "Run command: npm install left-pad",
      });
      // The notification fired synchronously with the push.
      expect(kinds).toEqual(["approval_requested"]);
      core.broker.denyAll();
      await expect(pending).resolves.toBe(false);
      // Toggle off: no further notifications.
      core.setSettings({ "ui.notifications": "false" });
      expect(core.getSettings().notificationsEnabled).toBe(false);
      const pending2 = core.broker.handler({ tool: "run_command", summary: "again" });
      expect(kinds).toEqual(["approval_requested"]);
      core.broker.denyAll();
      await expect(pending2).resolves.toBe(false);
    } finally {
      core.shutdown();
      store.close();
      await ws.cleanup();
    }
  });

  it("openInVsCode reports an honest error when `code` cannot be spawned", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "x\n" });
    const store = new ForgeStore(":memory:");
    const core = new DesktopCore({ store, baseConfig: baseConfig() });
    const oldPath = process.env["PATH"];
    try {
      await core.openWorkspace({ path: ws.root });
      process.env["PATH"] = "/nonexistent-forgeagent-test";
      await expect(core.openInVsCode()).rejects.toThrow(/"code" command was not found on PATH/);
    } finally {
      process.env["PATH"] = oldPath;
      core.shutdown();
      store.close();
      await ws.cleanup();
    }
  });
});
