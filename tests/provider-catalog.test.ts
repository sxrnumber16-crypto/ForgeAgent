import { createServer, type Server } from "node:http";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { DesktopCore } from "../src/desktop/handlers.js";
import { IPC, type AgentDonePush } from "../src/desktop/shared/ipc-types.js";
import { findProviderPreset, PROVIDER_PRESETS } from "../src/providers/catalog.js";
import type { ForgeConfig } from "../src/shared/config.js";
import { ForgeStore } from "../src/storage/db.js";
import { makeTempWorkspace } from "./helpers.js";

/**
 * v1.7: the built-in provider catalog, per-profile saved API keys, and
 * key-authenticated scans/runs. The stub server below records the
 * Authorization header of every request so the tests can prove the
 * saved key is what actually reaches the endpoint — and that it never
 * leaks into the settings view, the profiles list, audit rows, or
 * session exports.
 */

const KEY = "sk-test-7f3c9a1e-DEADBEEF-secret";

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

interface Stub {
  baseUrl: string;
  /** Authorization header of the most recent /models request (null = none seen). */
  modelsAuth: () => string | null;
  /** Authorization header of the most recent /chat/completions request. */
  chatAuth: () => string | null;
}

async function startStub(modelIds: string[]): Promise<Stub> {
  let modelsAuth: string | null = null;
  let chatAuth: string | null = null;
  server = createServer((req, res) => {
    if (req.url?.endsWith("/models")) {
      modelsAuth = req.headers.authorization ?? null;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: modelIds.map((id) => ({ id })) }));
      return;
    }
    if (req.url?.endsWith("/chat/completions")) {
      chatAuth = req.headers.authorization ?? null;
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [
              { message: { role: "assistant", content: "stub final" }, finish_reason: "stop" },
            ],
          }),
        );
      });
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: "not found" } }));
  });
  await new Promise<void>((r) => server?.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    modelsAuth: () => modelsAuth,
    chatAuth: () => chatAuth,
  };
}

const profileJson = (baseUrl: string) =>
  JSON.stringify([
    {
      id: "p1",
      name: "OpenAI",
      baseUrl,
      presetId: "openai",
      models: [{ id: "stub-1", enabled: true }],
      scannedAt: "2026-12-03T00:00:00.000Z",
    },
  ]);

describe("v1.7 provider catalog integrity", () => {
  it("has exactly the 23 verified presets with unique ids", () => {
    expect(PROVIDER_PRESETS).toHaveLength(23);
    const ids = PROVIDER_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(23);
    // GitHub Models was retired 2026-07-30 and must not come back.
    expect(findProviderPreset("github")).toBeUndefined();
  });

  it("every preset URL is https except the two local servers (http, loopback)", () => {
    for (const p of PROVIDER_PRESETS) {
      const url = new URL(p.baseUrl);
      if (p.id === "lmstudio" || p.id === "ollama") {
        expect(url.protocol).toBe("http:");
        expect(["localhost", "127.0.0.1"]).toContain(url.hostname);
        expect(p.requiresKey).toBe(false);
      } else {
        expect(url.protocol).toBe("https:");
        expect(p.requiresKey).toBe(true);
      }
    }
  });

  it("carries the verified base URLs for the headline providers", () => {
    expect(findProviderPreset("openai")?.baseUrl).toBe("https://api.openai.com/v1");
    expect(findProviderPreset("anthropic")?.baseUrl).toBe("https://api.anthropic.com/v1");
    expect(findProviderPreset("gemini")?.baseUrl).toBe(
      "https://generativelanguage.googleapis.com/v1beta/openai",
    );
    expect(findProviderPreset("groq")?.baseUrl).toBe("https://api.groq.com/openai/v1");
    expect(findProviderPreset("openrouter")?.baseUrl).toBe("https://openrouter.ai/api/v1");
    expect(findProviderPreset("perplexity")?.baseUrl).toBe("https://api.perplexity.ai");
    expect(findProviderPreset("lmstudio")?.baseUrl).toBe("http://localhost:1234/v1");
    expect(findProviderPreset("ollama")?.baseUrl).toBe("http://localhost:11434/v1");
  });

  it("listPresets serves the same catalog over the desktop core", () => {
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      const presets = core.listPresets();
      expect(presets).toHaveLength(23);
      expect(presets.map((p) => p.id)).toEqual(PROVIDER_PRESETS.map((p) => p.id));
    } finally {
      store.close();
    }
  });
});

describe("v1.7 scans authenticate with the key and return every model", () => {
  it("scanProfile sends the typed key as a Bearer header and keeps all 40 models", async () => {
    const ids = Array.from({ length: 40 }, (_, i) => `model-${i + 1}`);
    const stub = await startStub(ids);
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      const scan = await core.scanProfile({ baseUrl: stub.baseUrl, apiKey: KEY });
      expect(stub.modelsAuth()).toBe(`Bearer ${KEY}`);
      expect(scan.models).toEqual(ids);
    } finally {
      store.close();
    }
  });

  it("a scan with no key anywhere sends no Authorization header (local/custom path)", async () => {
    const stub = await startStub(["only-model"]);
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      const scan = await core.scanProfile({ baseUrl: stub.baseUrl });
      expect(stub.modelsAuth()).toBeNull();
      expect(scan.models).toEqual(["only-model"]);
    } finally {
      store.close();
    }
  });

  it("a rescan by profileId authenticates with the profile's SAVED key", async () => {
    const stub = await startStub(["stub-1", "stub-2"]);
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      core.setSettings({ "provider.profiles": profileJson(stub.baseUrl) });
      core.setProfileApiKey({ profileId: "p1", apiKey: KEY });
      const scan = await core.scanProfile({ baseUrl: stub.baseUrl, profileId: "p1" });
      expect(stub.modelsAuth()).toBe(`Bearer ${KEY}`);
      expect(scan.models).toEqual(["stub-1", "stub-2"]);
      await expect(
        core.scanProfile({ baseUrl: stub.baseUrl, profileId: "nope" }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    } finally {
      store.close();
    }
  });
});

describe("v1.7 per-profile API keys persist and stay secret", () => {
  it("a key saved on a profile survives a restart, masked everywhere but the key store", async () => {
    const ws = await makeTempWorkspace({});
    const dbPath = join(ws.root, "forgeagent.sqlite");
    const stub = await startStub(["stub-1"]);
    try {
      const store1 = new ForgeStore(dbPath);
      const core1 = new DesktopCore({ store: store1, baseConfig: baseConfig(dbPath) });
      core1.setSettings({ "provider.profiles": profileJson(stub.baseUrl) });
      expect(core1.setProfileApiKey({ profileId: "p1", apiKey: KEY })).toEqual({
        profileId: "p1",
        apiKeySet: true,
      });
      const view1 = core1.getSettings();
      expect(view1.profiles[0]?.hasApiKey).toBe(true);
      expect(view1.profiles[0]?.presetId).toBe("openai");
      // The key itself is in NONE of the surfaces the renderer or a
      // reader of the profiles list can see — only in its own entry.
      expect(JSON.stringify(view1)).not.toContain(KEY);
      expect(store1.getSetting("provider.profiles") ?? "").not.toContain(KEY);
      expect(store1.getSetting("provider.profileKeys") ?? "").toContain(KEY);
      store1.close();

      // A fresh core over the same database (an app restart) still has
      // the key: hasApiKey is recomputed from the key store.
      const store2 = new ForgeStore(dbPath);
      try {
        const core2 = new DesktopCore({ store: store2, baseConfig: baseConfig(dbPath) });
        expect(core2.getSettings().profiles[0]?.hasApiKey).toBe(true);
        // Removal works and persists too.
        expect(core2.setProfileApiKey({ profileId: "p1", apiKey: null })).toEqual({
          profileId: "p1",
          apiKeySet: false,
        });
        expect(core2.getSettings().profiles[0]?.hasApiKey).toBe(false);
        expect(store2.getSetting("provider.profileKeys") ?? "").not.toContain(KEY);
      } finally {
        store2.close();
      }
    } finally {
      await ws.cleanup();
    }
  });

  it("setProfileApiKey refuses unknown profiles and over-long keys", () => {
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      expect(() => core.setProfileApiKey({ profileId: "nope", apiKey: KEY })).toThrowError(
        /Unknown provider profile id/,
      );
      core.setSettings({ "provider.profiles": profileJson("http://127.0.0.1:9/v1") });
      expect(() =>
        core.setProfileApiKey({ profileId: "p1", apiKey: "k".repeat(501) }),
      ).toThrowError(/500/);
    } finally {
      store.close();
    }
  });

  it("deleting a profile prunes its saved key", () => {
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      core.setSettings({ "provider.profiles": profileJson("http://127.0.0.1:9/v1") });
      core.setProfileApiKey({ profileId: "p1", apiKey: KEY });
      expect(store.getSetting("provider.profileKeys") ?? "").toContain(KEY);
      core.setSettings({ "provider.profiles": "[]" });
      expect(store.getSetting("provider.profileKeys") ?? "").not.toContain(KEY);
    } finally {
      store.close();
    }
  });

  it("a Custom profile (no preset) still saves, scans, and round-trips", async () => {
    const stub = await startStub(["custom-1"]);
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      const view = core.setSettings({
        "provider.profiles": JSON.stringify([
          {
            id: "c1",
            name: "My Custom Endpoint",
            baseUrl: stub.baseUrl,
            models: [{ id: "custom-1", enabled: true }],
            scannedAt: null,
          },
        ]),
      });
      expect(view.profiles[0]?.presetId).toBeUndefined();
      expect(view.profiles[0]?.hasApiKey).toBe(false);
      const scan = await core.scanProfile({ baseUrl: stub.baseUrl });
      expect(scan.models).toEqual(["custom-1"]);
    } finally {
      store.close();
    }
  });
});

describe("v1.7 runs on a profile use its saved key — and never leak it", () => {
  it("the chat request carries the profile key; audit rows and exports never contain it", async () => {
    const stub = await startStub(["stub-1"]);
    const ws = await makeTempWorkspace({ "a.txt": "data" });
    const store = new ForgeStore(":memory:");
    const pushes: Array<{ channel: string; payload: unknown }> = [];
    try {
      const core = new DesktopCore({
        store,
        baseConfig: baseConfig(":memory:"),
        emit: (channel, payload) => pushes.push({ channel, payload }),
      });
      await core.openWorkspace({ path: ws.root });
      core.setSettings({
        "provider.profiles": profileJson(stub.baseUrl),
        "provider.activeProfileId": "p1",
      });
      core.setProfileApiKey({ profileId: "p1", apiKey: KEY });

      const { runId } = core.runAgent({ task: "say hello" });
      const deadline = Date.now() + 8000;
      let done: AgentDonePush | undefined;
      while (Date.now() < deadline && !done) {
        done = pushes
          .filter((p) => p.channel === IPC.agentDone)
          .map((p) => p.payload as AgentDonePush)
          .find((p) => p.runId === runId);
        if (!done) await new Promise((r) => setTimeout(r, 25));
      }
      expect(done).toBeDefined();
      // The run really reached the endpoint — with the profile's key.
      expect(stub.chatAuth()).toBe(`Bearer ${KEY}`);
      // …and the key appears in no audit row and no export format.
      expect(JSON.stringify(store.listAuditRecent(200))).not.toContain(KEY);
      const sessionId = core.listSessions()[0]?.id;
      expect(sessionId).toBeTruthy();
      for (const format of ["markdown", "json"] as const) {
        const out = core.exportSession({ id: sessionId, format });
        expect(out.content).not.toContain(KEY);
      }
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});
