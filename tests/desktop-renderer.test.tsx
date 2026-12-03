/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  ForgeApi,
  IpcResult,
  IpcSessionInfo,
  RecentWorkspace,
  SettingsView,
} from "../src/desktop/shared/ipc-types.js";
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
};

/** Per-test bridge state, reset in beforeEach. */
const state: {
  recents: RecentWorkspace[];
  sessions: IpcSessionInfo[];
  openedPaths: string[];
  questionCb: ((req: never) => void) | null;
  eventCb: ((push: never) => void) | null;
  doneCb: ((push: never) => void) | null;
  questionAnswers: Array<{ id: string; answer: string | null }>;
  modeCalls: string[];
  runCalls: Array<{ task: string; mode?: string }>;
  resumeCalls: string[];
} = {
  recents: [],
  sessions: [],
  openedPaths: [],
  questionCb: null,
  eventCb: null,
  doneCb: null,
  questionAnswers: [],
  modeCalls: [],
  runCalls: [],
  resumeCalls: [],
};

const fakeWorkspace = {
  root: "/tmp/fake",
  name: "fake",
  instructions: [
    { path: "/tmp/fake/AGENTS.md", name: "AGENTS.md", source: "workspace" as const, chars: 42 },
  ],
  instructionsTruncated: false,
};

/**
 * A fake window.forge bridge: every call returns the same empty-but-valid
 * shapes the real preload would deliver with no workspace open and an
 * empty database (unless a test seeds recents/sessions). This is the
 * renderer test double — it proves the UI renders its regions and empty
 * states and calls the right bridge methods, not that the core works
 * (the handler tests cover the core side).
 */
const fakeForge: ForgeApi = {
  pickWorkspace: async () => ok(fakeWorkspace),
  openWorkspace: async () => ok(fakeWorkspace),
  openWorkspacePath: async (path: string) => {
    state.openedPaths.push(path);
    const name = path.split("/").filter(Boolean).pop() ?? path;
    return ok({ ...fakeWorkspace, root: path, name });
  },
  listRecents: async () => ok(state.recents),
  workspaceInfo: async () => ok(null),
  listFiles: async () => ok({ path: "", entries: [] }),
  readFile: async () => ok({ path: "x", content: "", bytes: 0, truncated: false }),
  gitStatus: async () => ok({ isRepo: false, clean: true, entries: [] }),
  gitDiff: async () => ok({ isRepo: false, diff: "", truncated: false }),
  runAgent: async (task: string, _effort?: never, _attachments?: never, mode?: string) => {
    state.runCalls.push(mode === undefined ? { task } : { task, mode });
    return ok({ runId: "run-1" });
  },
  setMode: async (mode) => {
    state.modeCalls.push(mode);
    return ok({ mode });
  },
  resumeSession: async (id: string) => {
    state.resumeCalls.push(id);
    return ok({
      session: {
        id,
        createdAt: "2026-12-02T09:00:00.000Z",
        workspaceRoot: fakeWorkspace.root,
        title: "desktop",
        hasMessages: true,
      },
      workspace: fakeWorkspace,
      hasMessages: true,
      messages: [
        { role: "user" as const, content: "earlier task" },
        { role: "assistant" as const, content: "earlier answer" },
      ],
      mode: "build" as const,
    });
  },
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
  listCommands: async () =>
    ok([
      {
        name: "compact",
        description: "Compact the session context now",
        source: "builtin" as const,
        action: "compact" as const,
      },
    ]),
  mcpStatus: async () => ok([]),
  restartMcpServer: async (name: string) =>
    ok({
      name,
      state: "failed" as const,
      trusted: false,
      transport: "stdio" as const,
      tools: [],
      error: "stub",
    }),
  appInfo: async () => ok({ version: "1.2.0", dbPath: "/tmp/fake.sqlite", platform: "linux" }),
  getSettings: async () => ok(settings),
  setSettings: async () => ok(settings),
  setSessionApiKey: async () => ok({ apiKeySet: true }),
  listPresets: async () => ok([]),
  setProfileApiKey: async (profileId: string) => ok({ profileId, apiKeySet: true }),
  // v1.6 bridge additions (tabs/undo/worktree/export stubs).
  newSession: async () => ok({ sessionId: "sess-new" }),
  undoState: async () => ok({ available: false }),
  undoLastTurn: async () => ({
    ok: false as const,
    error: { code: "NOT_FOUND", message: "no auto-checkpoint" },
  }),
  createWorktree: async () => ({
    ok: false as const,
    error: { code: "WORKSPACE_ERROR", message: "not a git repository" },
  }),
  openInVsCode: async () => ok({ launched: true }),
  exportSession: async (id: string, format: "markdown" | "json") =>
    ok({
      filename: `export-${id}.${format === "json" ? "json" : "md"}`,
      content: "# export",
      format,
    }),
  saveExportFile: async () => ok({ saved: true, path: "/tmp/export.md" }),
  listSessions: async () => ok(state.sessions),
  getSession: async () => ({
    ok: false as const,
    error: { code: "NOT_FOUND", message: "no such session" },
  }),
  clearHistory: async () => ok({ sessions: 0, auditEvents: 0 }),
  listAudit: async () => ok([]),
  createCheckpoint: async () =>
    ok({ kind: "backup" as const, location: "/tmp/fake/.forgeagent", fileCount: 0 }),
  listAllFiles: async () => ok({ files: ["src/App.tsx", "README.md", ".env"] }),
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
  respondQuestion: async (questionId: string, answer: string | null) => {
    state.questionAnswers.push({ id: questionId, answer });
    return ok({ accepted: true });
  },
  onQuestionRequest: (cb) => {
    state.questionCb = cb as never;
    return () => {};
  },
  onAgentEvent: (cb) => {
    state.eventCb = cb as never;
    return () => {};
  },
  onAgentDone: (cb) => {
    state.doneCb = cb as never;
    return () => {};
  },
  onApprovalRequest: () => () => {},
};

beforeEach(() => {
  state.recents = [];
  state.sessions = [];
  state.openedPaths = [];
  state.questionCb = null;
  state.eventCb = null;
  state.doneCb = null;
  state.questionAnswers = [];
  state.modeCalls = [];
  state.runCalls = [];
  state.resumeCalls = [];
  (window as unknown as { forge: ForgeApi }).forge = fakeForge;
});

afterEach(() => {
  cleanup();
});

describe("desktop renderer (fake bridge)", () => {
  it("starts on Home with the empty state when nothing is stored", async () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "ForgeAgent" })).toBeTruthy();
    expect(await screen.findByText(/Open a project folder to begin/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open folder…" })).toBeTruthy();
  });

  it("Home renders projects and sessions from the bridge; clicking a project calls openPath", async () => {
    state.recents = [
      { root: "/home/u/proj-a", name: "proj-a", lastOpenedAt: "2026-12-02T10:00:00.000Z" },
      { root: "/home/u/proj-b", name: "proj-b", lastOpenedAt: "2026-12-01T10:00:00.000Z" },
    ];
    state.sessions = [
      {
        id: "sess-1",
        createdAt: "2026-12-02T09:00:00.000Z",
        workspaceRoot: "/home/u/proj-a",
        title: "desktop",
      },
    ];
    render(<App />);
    // Projects come from workspace:recents; the session row is labelled
    // by its workspace (the stored title is the "desktop" source tag).
    expect(await screen.findByRole("button", { name: "Open project proj-a" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open project proj-b" })).toBeTruthy();
    expect(screen.getByText("Recent sessions")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Open project proj-a" }));
    await waitFor(() => {
      expect(state.openedPaths).toEqual(["/home/u/proj-a"]);
    });
    // Opening the project lands in the workspace view.
    const input = (await screen.findByLabelText("Task")) as HTMLTextAreaElement;
    expect(input.disabled).toBe(false);
  });

  it("workspace view shows the activity, history, and review empty states", async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open folder…" }));
    // Conversation empty state for an open workspace.
    expect(await screen.findByText(/No messages yet/)).toBeTruthy();
    // Activity tab is the default right panel: live + stored empty states.
    expect(screen.getByText(/No activity yet/)).toBeTruthy();
    expect(screen.getByText(/No audit events stored yet/)).toBeTruthy();
    // The task input is enabled once a workspace is open, and the header
    // model pill + composer model chip show the configured model.
    const input = screen.getByLabelText("Task") as HTMLTextAreaElement;
    expect(input.disabled).toBe(false);
    expect(screen.getAllByText(/stub-model/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("tab", { name: "History" }));
    await waitFor(() => {
      expect(screen.getByText(/No stored sessions yet/)).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("tab", { name: "Review" }));
    await waitFor(() => {
      expect(screen.getByText(/No diffs yet/)).toBeTruthy();
    });
  });

  it("full-screen Settings shows the provider fields, the key notes, and the safety facts", async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    fireEvent.click(await screen.findByRole("button", { name: "Providers" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Provider endpoint (base URL)")).toBeTruthy();
    });
    const baseUrl = screen.getByLabelText("Provider endpoint (base URL)") as HTMLInputElement;
    expect(baseUrl.value).toBe("http://127.0.0.1:1234/v1");
    // v1.2: adding a profile asks for a name + endpoint only — models are
    // scanned, so there is no free-text Model field anywhere on the page.
    expect(screen.getByLabelText("Profile name")).toBeTruthy();
    expect(screen.queryByLabelText("Model")).toBeNull();
    expect(screen.queryByLabelText("Profile model")).toBeNull();
    const key = screen.getByLabelText(/API key for the direct endpoint/) as HTMLInputElement;
    expect(key.type).toBe("password");
    // v1.7 copy: the session key stays memory-only, while a key saved on
    // a profile is stored in the local database — the page says both.
    expect(screen.getByText(/gone when the app exits/)).toBeTruthy();
    expect(screen.getByText(/stored in the local database instead/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Test connection" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Safety" }));
    await waitFor(() => {
      expect(
        screen.getByText(/Inside the open workspace, normal work needs no approval/),
      ).toBeTruthy();
    });
    // The one real policy toggle: Strict mode (off by default).
    const strict = screen.getByRole("switch", {
      name: /Strict mode/,
    }) as HTMLInputElement;
    expect(strict.checked).toBe(false);
    expect(screen.getByText(/Secret files/)).toBeTruthy();
  });
});

describe("desktop renderer v1.3 surfaces (fake bridge)", () => {
  const openWs = async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open folder…" }));
    await screen.findByText(/No messages yet/);
  };

  it("shows the loaded instruction files and the context meter with Compact now", async () => {
    await openWs();
    expect(screen.getByLabelText("Loaded instruction files")).toBeTruthy();
    expect(screen.getByText(/AGENTS\.md \(workspace\)/)).toBeTruthy();
    expect(screen.getByLabelText("Context usage")).toBeTruthy();
    expect(screen.getByText(/Context 0 \/ 32,768 \(0%\)/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Compact now" })).toBeTruthy();
  });

  it("renders the plan checklist from update_plan results and context from the done push", async () => {
    await openWs();
    const eventCb = state.eventCb as unknown as (p: unknown) => void;
    const doneCb = state.doneCb as unknown as (p: unknown) => void;
    fireEvent.click(screen.getByRole("button", { name: /Send/ }));
    eventCb({
      runId: "run-1",
      event: {
        type: "tool_result",
        name: "update_plan",
        ok: true,
        detail: JSON.stringify({
          ok: true,
          data: {
            items: [
              { text: "Inspect the code", status: "done" },
              { text: "Ship the fix", status: "in_progress" },
            ],
          },
        }),
      },
    });
    expect(await screen.findByLabelText("Agent plan")).toBeTruthy();
    expect(screen.getByText("Inspect the code")).toBeTruthy();
    expect(screen.getByText("Ship the fix")).toBeTruthy();
    doneCb({
      runId: "run-1",
      result: {
        finalText: "done",
        iterations: 1,
        stopReason: "final",
        toolCalls: [],
        checks: { status: "not_run", attempts: 0 },
        context: {
          estimatedTokens: 16384,
          contextWindow: 32768,
          percent: 50,
          compacted: false,
          compactionFailed: false,
          providerTokens: 16384,
        },
      },
    });
    expect(await screen.findByText(/Context 16,384 \/ 32,768 \(50%\)/)).toBeTruthy();
    expect(screen.getByText(/provider-reported/)).toBeTruthy();
  });

  it("shows the ask_user question card above the composer and returns the chosen answer", async () => {
    await openWs();
    const questionCb = state.questionCb as unknown as (p: unknown) => void;
    questionCb({
      questionId: "q1",
      question: "Which database should I use?",
      options: ["SQLite", "Postgres"],
      allowFreeText: true,
    });
    expect(await screen.findByLabelText("Question: Which database should I use?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Answer: SQLite" }));
    await waitFor(() => {
      expect(state.questionAnswers).toEqual([{ id: "q1", answer: "SQLite" }]);
    });
  });
});

describe("desktop renderer v1.4 surfaces (fake bridge)", () => {
  const openWs = async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open folder…" }));
    await screen.findByText(/No messages yet/);
  };

  it("Plan/Build toggle persists the mode and the run carries it", async () => {
    await openWs();
    const planBtn = screen.getByRole("button", { name: "Plan" });
    const buildBtn = screen.getByRole("button", { name: "Build" });
    expect(buildBtn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(planBtn);
    await waitFor(() => expect(state.modeCalls).toEqual(["plan"]));
    expect(planBtn.getAttribute("aria-pressed")).toBe("true");
    const input = screen.getByLabelText("Task") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "Plan the refactor" } });
    fireEvent.click(screen.getByRole("button", { name: /Send/ }));
    await waitFor(() => {
      expect(state.runCalls).toEqual([{ task: "Plan the refactor", mode: "plan" }]);
    });
  });

  it("diagnostics status line shows the error count from project_diagnostics results", async () => {
    await openWs();
    const eventCb = state.eventCb as unknown as (p: unknown) => void;
    eventCb({
      runId: "run-1",
      event: {
        type: "tool_result",
        name: "project_diagnostics",
        ok: true,
        detail: JSON.stringify({
          ok: true,
          data: {
            detected: true,
            label: "npm run typecheck",
            status: "errors",
            errorCount: 3,
            exitCode: 1,
            checkedAt: "2026-12-02T10:00:00.000Z",
          },
        }),
      },
    });
    expect(await screen.findByLabelText("Diagnostics status")).toBeTruthy();
    expect(screen.getByText(/npm run typecheck — 3 errors/)).toBeTruthy();
  });

  it("a finished plan offers Build this plan, which runs it in Build mode", async () => {
    await openWs();
    fireEvent.click(screen.getByRole("button", { name: "Plan" }));
    await waitFor(() => expect(state.modeCalls).toEqual(["plan"]));
    const doneCb = state.doneCb as unknown as (p: unknown) => void;
    doneCb({
      runId: "run-1",
      result: {
        finalText: "1. Edit src/App.tsx. 2. Run the tests.",
        iterations: 2,
        stopReason: "final",
        toolCalls: [],
        checks: { status: "not_run", attempts: 0 },
        mode: "plan",
        diagnostics: null,
      },
    });
    const buildBtn = await screen.findByRole("button", { name: "Build this plan" });
    fireEvent.click(buildBtn);
    await waitFor(() => {
      expect(state.runCalls).toHaveLength(1);
    });
    expect(state.runCalls[0]?.mode).toBe("build");
    expect(state.runCalls[0]?.task).toContain("Implement this plan:");
    expect(state.runCalls[0]?.task).toContain("1. Edit src/App.tsx.");
    expect(state.modeCalls).toEqual(["plan", "build"]);
  });

  it("Home session rows offer Resume, which restores the stored conversation", async () => {
    state.sessions = [
      {
        id: "sess-9",
        createdAt: "2026-12-02T09:00:00.000Z",
        workspaceRoot: "/tmp/fake",
        title: "desktop",
        hasMessages: true,
      },
    ];
    render(<App />);
    const resumeBtn = await screen.findByRole("button", {
      name: "Resume session from 2026-12-02T09:00:00.000Z",
    });
    fireEvent.click(resumeBtn);
    await waitFor(() => expect(state.resumeCalls).toEqual(["sess-9"]));
    // The stored conversation is seeded into the chat.
    expect(await screen.findByText("earlier task")).toBeTruthy();
    expect(screen.getByText("earlier answer")).toBeTruthy();
    expect(screen.getByText(/Session resumed/)).toBeTruthy();
  });
});

describe("desktop renderer v1.3 surfaces (fake bridge) — mentions", () => {
  const openWs = async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open folder…" }));
    await screen.findByText(/No messages yet/);
  };

  it("@mention picker lists workspace files and adds a chip; secret files are never offered by the core list", async () => {
    await openWs();
    const input = screen.getByLabelText("Task") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "Fix @src/Ap" } });
    const choice = await screen.findByRole("option", { name: "Mention src/App.tsx" });
    fireEvent.click(choice);
    expect(await screen.findByLabelText("Attachments")).toBeTruthy();
    expect(screen.getByText("@src/App.tsx")).toBeTruthy();
  });
});
