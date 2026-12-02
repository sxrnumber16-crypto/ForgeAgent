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
};

/**
 * A fake window.forge bridge: every call returns the same empty-but-valid
 * shapes the real preload would deliver with no workspace open and an
 * empty database. This is the renderer test double — it proves the UI
 * renders its regions and empty states, not that the core works (the
 * handler tests cover the core side).
 */
const fakeForge: ForgeApi = {
  pickWorkspace: async () => ok(null),
  openWorkspace: async () => ok({ root: "/tmp/fake", name: "fake" }),
  workspaceInfo: async () => ok(null),
  listFiles: async () => ok({ entries: [] }),
  readFile: async () => ok({ path: "x", content: "", truncated: false }),
  gitStatus: async () => ok({ isRepo: false, branch: null, clean: true, entries: [] }),
  gitDiff: async () => ok({ isRepo: false, diff: "" }),
  runAgent: async () => ok({ runId: "run-1" }),
  cancelAgent: async () => ok({ cancelled: true }),
  respondApproval: async () => ok({ delivered: true }),
  testProvider: async () =>
    ok({
      ok: false,
      baseUrl: settings.baseUrl,
      model: settings.model,
      isLocal: true,
      latencyMs: 1,
      toolCalling: "unknown" as const,
      warnings: [],
      error: "stub: no server",
    }),
  getSettings: async () => ok(settings),
  setSettings: async () => ok(settings),
  setSessionApiKey: async () => ok({ apiKeySet: true }),
  listSessions: async () => ok([]),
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
  (window as unknown as { forge: ForgeApi }).forge = fakeForge;
});

afterEach(() => {
  cleanup();
});

describe("desktop renderer (fake bridge)", () => {
  it("renders the main regions and empty states with no workspace open", async () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "ForgeAgent" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open folder…" })).toBeTruthy();
    expect(screen.getByText(/Choose a project folder to begin/)).toBeTruthy();
    expect(screen.getByText(/Open a workspace folder, then describe a task/)).toBeTruthy();
    // Activity tab is the default right panel: live + stored empty states.
    expect(screen.getByText(/No activity yet/)).toBeTruthy();
    expect(screen.getByText(/No audit events stored yet/)).toBeTruthy();
    // The task input is disabled until a workspace is open.
    const input = screen.getByLabelText("Task") as HTMLTextAreaElement;
    expect(input.disabled).toBe(true);
    await waitFor(() => {
      expect(screen.getByText(/stub-model/)).toBeTruthy();
    });
  });

  it("Settings screen shows the provider fields and the session-only key note", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Provider endpoint (base URL)")).toBeTruthy();
    });
    const baseUrl = screen.getByLabelText("Provider endpoint (base URL)") as HTMLInputElement;
    expect(baseUrl.value).toBe("http://127.0.0.1:1234/v1");
    const model = screen.getByLabelText("Model") as HTMLInputElement;
    expect(model.value).toBe("stub-model");
    const key = screen.getByLabelText(/API key/) as HTMLInputElement;
    expect(key.type).toBe("password");
    expect(screen.getByText(/never written to disk/)).toBeTruthy();
    expect(screen.getByText(/Every terminal command requires your explicit approval/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Test connection" })).toBeTruthy();
  });

  it("History tab shows its empty state and Diff tab explains where diffs appear", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("tab", { name: "History" }));
    await waitFor(() => {
      expect(screen.getByText(/No stored sessions yet/)).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("tab", { name: "Diff" }));
    await waitFor(() => {
      expect(screen.getByText(/No diffs yet/)).toBeTruthy();
    });
  });
});
