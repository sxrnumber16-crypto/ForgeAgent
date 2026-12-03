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
      // v1.7 wording: settings:set still refuses key-like keys outright —
      // keys travel only through the dedicated key channels.
      expect(() => core.setSettings({ "provider.apiKey": "sk-should-not-stick" })).toThrowError(
        /dedicated key channels/,
      );
      expect(() => core.setSettings({ apiKey: "sk-should-not-stick" })).toThrowError(
        /dedicated key channels/,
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

describe("DesktopCore recent workspaces (Home screen)", () => {
  it("records opens most-recent-first, dedupes, and persists across instances", async () => {
    const dir = await mkdtemp(join(tmpdir(), "forgeagent-recents-"));
    const dbPath = join(dir, "test.sqlite");
    const wsA = await makeTempWorkspace({ "a.txt": "a" });
    const wsB = await makeTempWorkspace({ "b.txt": "b" });
    try {
      const store1 = new ForgeStore(dbPath);
      const core1 = new DesktopCore({ store: store1, baseConfig: baseConfig(dbPath) });
      expect(core1.listRecents()).toEqual([]);
      const infoA = await core1.openWorkspacePath({ path: wsA.root });
      const infoB = await core1.openWorkspacePath({ path: wsB.root });
      let recents = core1.listRecents();
      expect(recents.map((r) => r.root)).toEqual([infoB.root, infoA.root]);
      expect(recents[0]?.name).toBe(infoB.name);
      expect(typeof recents[0]?.lastOpenedAt).toBe("string");
      // Reopening A moves it to the front without duplicating it.
      await core1.openWorkspacePath({ path: wsA.root });
      recents = core1.listRecents();
      expect(recents.map((r) => r.root)).toEqual([infoA.root, infoB.root]);
      store1.close();

      // A new core over the same store sees the persisted recents.
      const store2 = new ForgeStore(dbPath);
      const core2 = new DesktopCore({ store: store2, baseConfig: baseConfig(dbPath) });
      expect(core2.listRecents().map((r) => r.root)).toEqual([infoA.root, infoB.root]);
      store2.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
      await wsA.cleanup();
      await wsB.cleanup();
    }
  });

  it("caps the recents list at 12, dropping the oldest", async () => {
    const store = new ForgeStore(":memory:");
    const made: Array<{ root: string; cleanup: () => Promise<void> }> = [];
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      const roots: string[] = [];
      for (let i = 0; i < 13; i++) {
        const ws = await makeTempWorkspace({});
        made.push(ws);
        const info = await core.openWorkspacePath({ path: ws.root });
        roots.push(info.root);
      }
      const recents = core.listRecents();
      expect(recents).toHaveLength(12);
      expect(recents[0]?.root).toBe(roots[12]);
      expect(recents.map((r) => r.root)).not.toContain(roots[0]);
    } finally {
      store.close();
      for (const ws of made) await ws.cleanup();
    }
  });

  it("openWorkspacePath refuses a missing folder and a file with a typed error", async () => {
    const store = new ForgeStore(":memory:");
    const ws = await makeTempWorkspace({ "a.txt": "data" });
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      await expect(
        core.openWorkspacePath({ path: join(tmpdir(), "forgeagent-no-such-folder-xyz") }),
      ).rejects.toMatchObject({ code: "WORKSPACE_ERROR" });
      await expect(core.openWorkspacePath({ path: join(ws.root, "a.txt") })).rejects.toMatchObject({
        code: "WORKSPACE_ERROR",
      });
      // Failed opens are not recorded as recents.
      expect(core.listRecents()).toEqual([]);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("DesktopCore provider profiles", () => {
  // The fixtures intentionally use the v1.1 shape ({…, model}) — v1.2
  // migrates them on read to {…, models: [{id, enabled}], scannedAt}.
  const profiles = [
    { id: "p1", name: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1", model: "qwen-test" },
    { id: "p2", name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", model: "llama-test" },
  ];
  // v1.7: the settings view annotates each profile with hasApiKey
  // (false here — no keys saved); the stored shape is unchanged.
  const migrated = [
    {
      id: "p1",
      name: "LM Studio",
      baseUrl: "http://127.0.0.1:1234/v1",
      models: [{ id: "qwen-test", enabled: true }],
      scannedAt: null,
      hasApiKey: false,
    },
    {
      id: "p2",
      name: "Ollama",
      baseUrl: "http://127.0.0.1:11434/v1",
      models: [{ id: "llama-test", enabled: true }],
      scannedAt: null,
      hasApiKey: false,
    },
  ];

  it("round-trips profiles (v1.1 shape migrated on read) and persists them across instances", async () => {
    const dir = await mkdtemp(join(tmpdir(), "forgeagent-profiles-"));
    const dbPath = join(dir, "test.sqlite");
    try {
      const store1 = new ForgeStore(dbPath);
      const core1 = new DesktopCore({ store: store1, baseConfig: baseConfig(dbPath) });
      const view = core1.setSettings({ "provider.profiles": JSON.stringify(profiles) });
      expect(view.profiles).toEqual(migrated);
      expect(view.activeProfileId).toBeNull();
      store1.close();

      const store2 = new ForgeStore(dbPath);
      const core2 = new DesktopCore({ store: store2, baseConfig: baseConfig(dbPath) });
      expect(core2.getSettings().profiles).toEqual(migrated);
      store2.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("setting a profile active applies its baseUrl and model to the live config", async () => {
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      core.setSettings({ "provider.profiles": JSON.stringify(profiles) });
      const view = core.setSettings({ "provider.activeProfileId": "p2" });
      expect(view.activeProfileId).toBe("p2");
      expect(view.baseUrl).toBe("http://127.0.0.1:11434/v1");
      expect(view.model).toBe("llama-test");
      // A direct model edit that diverges from the profile clears the link.
      const diverged = core.setSettings({ "provider.model": "something-else" });
      expect(diverged.activeProfileId).toBeNull();
      expect(diverged.model).toBe("something-else");
    } finally {
      store.close();
    }
  });

  it("refuses malformed profiles, secret-bearing profiles, and unknown active ids", async () => {
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      expect(() => core.setSettings({ "provider.profiles": "not json" })).toThrowError(
        /JSON array/,
      );
      expect(() =>
        core.setSettings({
          "provider.profiles": JSON.stringify([{ ...profiles[0], apiKey: "sk-nope" }]),
        }),
      ).toThrowError(/unsupported field/);
      expect(store.getSetting("provider.profiles")).toBeNull();
      core.setSettings({ "provider.profiles": JSON.stringify(profiles) });
      expect(() => core.setSettings({ "provider.activeProfileId": "nope" })).toThrowError(
        /Unknown provider profile id/,
      );
    } finally {
      store.close();
    }
  });
});

describe("DesktopCore listModels", () => {
  it("returns the model ids the active endpoint reports", async () => {
    server = createServer((req, res) => {
      if (req.url?.endsWith("/models")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "m1" }, { id: "m2" }] }));
      } else {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "not found" } }));
      }
    });
    await new Promise<void>((r) => server?.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({
        store,
        baseConfig: baseConfig(":memory:", `http://127.0.0.1:${port}/v1`),
      });
      const out = await core.listModels();
      expect(out.models).toEqual(["m1", "m2"]);
      expect(out.isLocal).toBe(true);
      expect(out.baseUrl).toBe(`http://127.0.0.1:${port}/v1`);
    } finally {
      store.close();
    }
  });

  it("surfaces an unreachable endpoint as a typed PROVIDER_ERROR, not an empty list", async () => {
    server = createServer((_req, res) => {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "boom" } }));
    });
    await new Promise<void>((r) => server?.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({
        store,
        baseConfig: baseConfig(":memory:", `http://127.0.0.1:${port}/v1`),
      });
      await expect(core.listModels()).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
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
