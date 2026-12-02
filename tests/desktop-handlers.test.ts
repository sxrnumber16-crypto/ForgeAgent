import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DesktopCore } from "../src/desktop/handlers.js";
import { IPC, type AgentDonePush } from "../src/desktop/shared/ipc-types.js";
import type { ForgeConfig } from "../src/shared/config.js";
import { ForgeStore } from "../src/storage/db.js";
import { makeTempWorkspace } from "./helpers.js";

function baseConfig(dbPath: string, baseUrl = "http://127.0.0.1:9/v1"): ForgeConfig {
  return {
    provider: { baseUrl, model: "stub-model", timeoutMs: 5000 },
    dbPath,
    maxAgentIterations: 4,
  };
}

let server: Server | null = null;
afterEach(async () => {
  if (server) {
    const s = server;
    server = null;
    await new Promise<void>((r) => s.close(() => r()));
  }
});

describe("DesktopCore settings", () => {
  it("persists provider + theme settings across instances via ForgeStore", async () => {
    const dir = await mkdtemp(join(tmpdir(), "forgeagent-desktop-"));
    const dbPath = join(dir, "test.sqlite");
    try {
      const store1 = new ForgeStore(dbPath);
      const core1 = new DesktopCore({ store: store1, baseConfig: baseConfig(dbPath) });
      const view = core1.setSettings({
        "provider.baseUrl": "http://127.0.0.1:11434/v1",
        "provider.model": "llama-test",
        "ui.theme": "light",
      });
      expect(view.baseUrl).toBe("http://127.0.0.1:11434/v1");
      expect(view.model).toBe("llama-test");
      expect(view.theme).toBe("light");
      expect(view.isLocal).toBe(true);
      store1.close();

      // A new core over the same store sees the persisted values.
      const store2 = new ForgeStore(dbPath);
      const core2 = new DesktopCore({ store: store2, baseConfig: baseConfig(dbPath) });
      const view2 = core2.getSettings();
      expect(view2.baseUrl).toBe("http://127.0.0.1:11434/v1");
      expect(view2.model).toBe("llama-test");
      expect(view2.theme).toBe("light");
      store2.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("settings:set refuses to persist an API key (or unknown keys)", async () => {
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      expect(() => core.setSettings({ "provider.apiKey": "sk-should-not-stick" })).toThrowError(
        /never persisted/,
      );
      expect(() => core.setSettings({ apiKey: "sk-should-not-stick" })).toThrowError(
        /never persisted/,
      );
      expect(() => core.setSettings({ "ui.fontSize": "15" })).toThrowError(/Unknown settings key/);
      expect(store.getSetting("provider.apiKey")).toBeNull();
      expect(store.getSetting("apiKey")).toBeNull();
    } finally {
      store.close();
    }
  });

  it("session API key lives in memory only and is gone for a new instance", async () => {
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      expect(core.getSettings().apiKeySet).toBe(false);
      const r = core.setSessionApiKey({ apiKey: "sk-session-only" });
      expect(r.apiKeySet).toBe(true);
      expect(core.getSettings().sessionApiKeySet).toBe(true);
      // Nothing was written to the settings table under any key-like name.
      expect(store.getSetting("provider.apiKey")).toBeNull();
      expect(store.getSetting("apiKey")).toBeNull();
      // A fresh core over the same store does not have the key.
      const core2 = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      expect(core2.getSettings().sessionApiKeySet).toBe(false);
      expect(core2.getSettings().apiKeySet).toBe(false);
    } finally {
      store.close();
    }
  });
});

describe("DesktopCore files", () => {
  it("files:list hides secret files and excluded directories", async () => {
    const ws = await makeTempWorkspace({
      "visible.txt": "hello",
      ".env": "SECRET=1",
      "api.key": "key-material",
      "sub/inner.ts": "export {};",
      "sub/.env.local": "SECRET=2",
    });
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      await core.openWorkspace({ path: ws.root });
      const root = await core.listFiles({ relPath: "." });
      const names = root.entries.map((e) => e.name);
      expect(names).toContain("visible.txt");
      expect(names).toContain("sub");
      expect(names).not.toContain(".env");
      expect(names).not.toContain("api.key");
      const sub = await core.listFiles({ relPath: "sub" });
      expect(sub.entries.map((e) => e.name)).toEqual(["inner.ts"]);
      // Reading a secret through the handler is a typed refusal.
      await expect(core.readFile({ relPath: ".env" })).rejects.toMatchObject({
        code: "SECRET_FILE",
      });
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("handlers require an open workspace", async () => {
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      await expect(core.listFiles({ relPath: "." })).rejects.toMatchObject({
        code: "WORKSPACE_ERROR",
      });
      expect(core.workspaceInfo()).toBeNull();
    } finally {
      store.close();
    }
  });
});

describe("DesktopCore agent runs", () => {
  it("rejects a second concurrent run while one is in progress", async () => {
    // Stub provider endpoint that holds the completion until released.
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        void gate.then(() => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              choices: [
                { message: { role: "assistant", content: "stub final" }, finish_reason: "stop" },
              ],
            }),
          );
        });
      });
    });
    await new Promise<void>((r) => server?.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}/v1`;

    const ws = await makeTempWorkspace({ "a.txt": "data" });
    const store = new ForgeStore(":memory:");
    const pushes: Array<{ channel: string; payload: unknown }> = [];
    try {
      const core = new DesktopCore({
        store,
        baseConfig: baseConfig(":memory:", baseUrl),
        emit: (channel, payload) => pushes.push({ channel, payload }),
      });
      await core.openWorkspace({ path: ws.root });
      const first = core.runAgent({ task: "first task" });
      expect(first.runId).toBeTruthy();
      expect(core.hasActiveRun).toBe(true);
      expect(() => core.runAgent({ task: "second task" })).toThrowError(/already in progress/);

      // Cancel the first run; the done push must still arrive.
      expect(core.cancelAgent({ runId: first.runId }).cancelled).toBe(true);
      release();
      const deadline = Date.now() + 5000;
      let done: AgentDonePush | undefined;
      while (Date.now() < deadline && !done) {
        done = pushes
          .filter((p) => p.channel === IPC.agentDone)
          .map((p) => p.payload as AgentDonePush)
          .find((p) => p.runId === first.runId);
        if (!done) await new Promise((r) => setTimeout(r, 25));
      }
      expect(done).toBeDefined();
      expect(core.hasActiveRun).toBe(false);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});
