/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ForgeApi, IpcResult, SettingsView } from "../src/desktop/shared/ipc-types.js";
import { App } from "../src/desktop/renderer/App.js";

const ok = <T,>(data: T): IpcResult<T> => ({ ok: true, data });

const settings: SettingsView = {
  baseUrl: "http://127.0.0.1:1234/v1",
  model: "stub-model",
  isLocal: true,
  apiKeySet: false,
  sessionApiKeySet: false,
  theme: "dark",
  effort: "auto",
  strictApprovals: false,
  profiles: [],
  activeProfileId: null,
  mcpServers: [],
  formattersAuto: true,
  notificationsEnabled: true,
};

const state: {
  newSessionCalls: number;
  undoCalls: number;
  exportCalls: Array<{ id: string; format: string }>;
  sessionSeq: number;
  doneCb: ((push: never) => void) | null;
} = { newSessionCalls: 0, undoCalls: 0, exportCalls: [], sessionSeq: 0, doneCb: null };

const fakeWorkspace = {
  root: "/tmp/fake",
  name: "fake",
  sessionId: "sess-1",
  instructions: [],
  instructionsTruncated: false,
};

const fakeForge: ForgeApi = {
  pickWorkspace: async () => ok(fakeWorkspace),
  openWorkspace: async () => ok(fakeWorkspace),
  openWorkspacePath: async () => ok(fakeWorkspace),
  listRecents: async () => ok([]),
  workspaceInfo: async () => ok(null),
  listFiles: async () => ok({ path: "", entries: [] }),
  readFile: async () => ok({ path: "x", content: "", bytes: 0, truncated: false }),
  gitStatus: async () => ok({ isRepo: true, branch: "main", clean: true, entries: [] }),
  gitDiff: async () => ok({ isRepo: true, diff: "", truncated: false }),
  runAgent: async () => {
    // Complete the run shortly after it starts so the app leaves the
    // "running" state (tabs/undo are locked while a run is active).
    setTimeout(() => {
      (state.doneCb as unknown as ((p: unknown) => void) | null)?.({
        runId: "run-1",
        result: {
          finalText: "done",
          iterations: 1,
          stopReason: "final",
          toolCalls: [],
          checks: { status: "not_run", attempts: 0 },
        },
      });
    }, 10);
    return ok({ runId: "run-1" });
  },
  setMode: async (mode) => ok({ mode }),
  resumeSession: async (id: string) =>
    ok({
      session: {
        id,
        createdAt: "2026-12-02T09:00:00.000Z",
        workspaceRoot: fakeWorkspace.root,
        title: "desktop",
        hasMessages: true,
      },
      workspace: fakeWorkspace,
      hasMessages: true,
      messages: [{ role: "user" as const, content: `stored message of ${id}` }],
      mode: "build" as const,
    }),
  cancelAgent: async () => ok({ cancelled: true }),
  respondApproval: async () => ok({ accepted: true }),
  testProvider: async () =>
    ok({
      ok: false,
      providerId: "openai-compatible",
      baseUrl: settings.baseUrl,
      model: settings.model,
      isLocal: true,
      latencyMs: 1,
      toolCalling: "unknown" as const,
      warnings: [],
      error: "stub: no server",
    }),
  listModels: async () => ok({ models: [], baseUrl: settings.baseUrl, isLocal: true }),
  scanProfile: async (baseUrl: string) => ok({ baseUrl, isLocal: true, models: ["stub-model"] }),
  listSkills: async () => ok([]),
  listCommands: async () => ok([]),
  mcpStatus: async () => ok([]),
  restartMcpServer: async (name: string) =>
    ok({ name, state: "failed" as const, trusted: false, transport: "stdio" as const, tools: [] }),
  appInfo: async () => ok({ version: "1.6.0", dbPath: "/tmp/fake.sqlite", platform: "linux" }),
  getSettings: async () => ok(settings),
  setSettings: async () => ok(settings),
  setSessionApiKey: async () => ok({ apiKeySet: true }),
  listPresets: async () => ok([]),
  setProfileApiKey: async (profileId: string) => ok({ profileId, apiKeySet: true }),
  listSessions: async () => ok([]),
  getSession: async () => ({
    ok: false as const,
    error: { code: "NOT_FOUND", message: "no such session" },
  }),
  newSession: async () => {
    state.newSessionCalls++;
    return ok({ sessionId: `sess-new-${++state.sessionSeq}` });
  },
  undoState: async () => ok({ available: true, checkpointId: "c1", label: "auto/sess-1/1" }),
  undoLastTurn: async () => {
    state.undoCalls++;
    return ok({
      checkpointId: "c1",
      filesRestored: 2,
      note: "Undid the last turn: the workspace files were restored to the auto-checkpoint taken before that turn (auto/sess-1/1; 2 file(s) restored).",
    });
  },
  createWorktree: async () =>
    ok({
      root: "/tmp/fake-wt-main",
      name: "fake-wt-main",
      branch: "forge/main",
      sourceRoot: "/tmp/fake",
    }),
  openInVsCode: async () => ok({ launched: true }),
  exportSession: async (id: string, format: "markdown" | "json") => {
    state.exportCalls.push({ id, format });
    return ok({ filename: `export.${format === "json" ? "json" : "md"}`, content: "# x", format });
  },
  saveExportFile: async () => ok({ saved: true, path: "/tmp/export.md" }),
  clearHistory: async () => ok({ sessions: 0, auditEvents: 0 }),
  listAudit: async () => ok([]),
  createCheckpoint: async () =>
    ok({ id: "c", kind: "backup" as const, location: "/tmp/fake/.forgeagent", fileCount: 0 }),
  listAllFiles: async () => ok({ files: [] }),
  compactNow: async () =>
    ok({
      compacted: false,
      compactionFailed: false,
      message: "Nothing to compact yet.",
      context: {
        estimatedTokens: 10,
        contextWindow: 32768,
        percent: 0,
        compacted: false,
        compactionFailed: false,
      },
    }),
  respondQuestion: async () => ok({ accepted: true }),
  onQuestionRequest: () => () => {},
  onAgentEvent: () => () => {},
  onAgentDone: (cb) => {
    state.doneCb = cb as never;
    return () => {};
  },
  onApprovalRequest: () => () => {},
};

beforeEach(() => {
  state.newSessionCalls = 0;
  state.undoCalls = 0;
  state.exportCalls = [];
  state.sessionSeq = 0;
  (window as unknown as { forge: ForgeApi }).forge = fakeForge;
});

afterEach(() => {
  cleanup();
});

async function openWs() {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Open folder…" }));
  await screen.findByText(/No messages yet/);
}

describe("desktop renderer v1.6 surfaces (fake bridge)", () => {
  it("session tabs: a new tab starts empty, and switching back restores the first tab's conversation", async () => {
    await openWs();
    // Tab strip: one tab + New tab + the workspace actions.
    expect(screen.getByRole("tab", { name: "Session 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Undo last turn" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open worktree copy" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open in VS Code" })).toBeTruthy();

    // Type + send a message in tab 1 (the fake run never completes,
    // but the user message is in the chat immediately).
    const input = screen.getByLabelText("Task") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "tab one task" } });
    fireEvent.click(screen.getByRole("button", { name: /Send/ }));
    expect(await screen.findByText("tab one task")).toBeTruthy();
    // Wait for the fake run to complete (Send button returns).
    expect(await screen.findByRole("button", { name: /Send/ })).toBeTruthy();

    // New tab: fresh, empty conversation.
    fireEvent.click(screen.getByRole("button", { name: "New session tab" }));
    await waitFor(() => expect(state.newSessionCalls).toBe(1));
    expect(await screen.findByRole("tab", { name: "Session 2" })).toBeTruthy();
    expect(screen.queryByText("tab one task")).toBeNull();
    expect(screen.getByText(/No messages yet/)).toBeTruthy();

    // Switch back: tab 1's conversation is restored from its cache.
    fireEvent.click(screen.getByRole("tab", { name: "Session 1" }));
    expect(await screen.findByText("tab one task")).toBeTruthy();
  });

  it("Undo asks for confirmation first, then restores and appends the note", async () => {
    await openWs();
    const undoBtn = await screen.findByRole("button", { name: "Undo last turn" });
    expect((undoBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(undoBtn);
    // Confirmation card appears; nothing restored yet.
    expect(await screen.findByLabelText("Confirm undo last turn")).toBeTruthy();
    expect(state.undoCalls).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Restore files" }));
    await waitFor(() => expect(state.undoCalls).toBe(1));
    expect(await screen.findByText(/Undid the last turn/)).toBeTruthy();
  });

  it("the tab menu exports the session as Markdown and JSON", async () => {
    await openWs();
    fireEvent.click(screen.getByRole("button", { name: "Session actions for Session 1" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Export as Markdown" }));
    await waitFor(() => expect(state.exportCalls).toEqual([{ id: "sess-1", format: "markdown" }]));
    fireEvent.click(screen.getByRole("button", { name: "Session actions for Session 1" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Export as JSON" }));
    await waitFor(() =>
      expect(state.exportCalls).toEqual([
        { id: "sess-1", format: "markdown" },
        { id: "sess-1", format: "json" },
      ]),
    );
    expect(await screen.findByText(/Session exported to/)).toBeTruthy();
  });
});
