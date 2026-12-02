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
};

/** Per-test bridge state, reset in beforeEach. */
const state: {
  recents: RecentWorkspace[];
  sessions: IpcSessionInfo[];
  openedPaths: string[];
} = { recents: [], sessions: [], openedPaths: [] };

/**
 * A fake window.forge bridge: every call returns the same empty-but-valid
 * shapes the real preload would deliver with no workspace open and an
 * empty database (unless a test seeds recents/sessions). This is the
 * renderer test double — it proves the UI renders its regions and empty
 * states and calls the right bridge methods, not that the core works
 * (the handler tests cover the core side).
 */
const fakeForge: ForgeApi = {
  pickWorkspace: async () => ok({ root: "/tmp/fake", name: "fake" }),
  openWorkspace: async () => ok({ root: "/tmp/fake", name: "fake" }),
  openWorkspacePath: async (path: string) => {
    state.openedPaths.push(path);
    const name = path.split("/").filter(Boolean).pop() ?? path;
    return ok({ root: path, name });
  },
  listRecents: async () => ok(state.recents),
  workspaceInfo: async () => ok(null),
  listFiles: async () => ok({ path: "", entries: [] }),
  readFile: async () => ok({ path: "x", content: "", bytes: 0, truncated: false }),
  gitStatus: async () => ok({ isRepo: false, clean: true, entries: [] }),
  gitDiff: async () => ok({ isRepo: false, diff: "", truncated: false }),
  runAgent: async () => ok({ runId: "run-1" }),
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
  appInfo: async () => ok({ version: "1.2.0", dbPath: "/tmp/fake.sqlite", platform: "linux" }),
  getSettings: async () => ok(settings),
  setSettings: async () => ok(settings),
  setSessionApiKey: async () => ok({ apiKeySet: true }),
  listSessions: async () => ok(state.sessions),
  getSession: async () => ({
    ok: false as const,
    error: { code: "NOT_FOUND", message: "no such session" },
  }),
  clearHistory: async () => ok({ sessions: 0, auditEvents: 0 }),
  listAudit: async () => ok([]),
  createCheckpoint: async () =>
    ok({ kind: "backup" as const, location: "/tmp/fake/.forgeagent", fileCount: 0 }),
  onAgentEvent: () => () => {},
  onAgentDone: () => () => {},
  onApprovalRequest: () => () => {},
};

beforeEach(() => {
  state.recents = [];
  state.sessions = [];
  state.openedPaths = [];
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

  it("full-screen Settings shows the provider fields, the session-only key note, and the safety facts", async () => {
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
    const key = screen.getByLabelText(/API key/) as HTMLInputElement;
    expect(key.type).toBe("password");
    expect(screen.getByText(/never written to disk/)).toBeTruthy();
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
