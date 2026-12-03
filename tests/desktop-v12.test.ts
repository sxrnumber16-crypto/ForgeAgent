import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { DesktopCore } from "../src/desktop/handlers.js";
import { mergeScannedModels } from "../src/desktop/shared/ipc-types.js";
import type { ForgeConfig } from "../src/shared/config.js";
import { defaultSkillsDir } from "../src/skills/skills.js";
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

async function startModelsServer(ids: string[]): Promise<string> {
  server = createServer((req, res) => {
    if (req.url?.endsWith("/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: ids.map((id) => ({ id })) }));
    } else {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "not found" } }));
    }
  });
  await new Promise<void>((r) => server?.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return `http://127.0.0.1:${port}/v1`;
}

describe("DesktopCore v1.2: provider scan + scanned-model profiles", () => {
  it("scanProfile returns the endpoint's model ids (the scan-on-add path)", async () => {
    const base = await startModelsServer(["m-a", "m-b", "m-c"]);
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      const scan = await core.scanProfile({ baseUrl: base });
      expect(scan.models).toEqual(["m-a", "m-b", "m-c"]);
      expect(scan.isLocal).toBe(true);
      // The renderer persists exactly this shape; it round-trips.
      const view = core.setSettings({
        "provider.profiles": JSON.stringify([
          {
            id: "p1",
            name: "Stub",
            baseUrl: base,
            models: scan.models.map((id) => ({ id, enabled: true })),
            scannedAt: "2026-12-02T00:00:00.000Z",
          },
        ]),
      });
      expect(view.profiles[0]?.models).toEqual([
        { id: "m-a", enabled: true },
        { id: "m-b", enabled: true },
        { id: "m-c", enabled: true },
      ]);
      expect(view.profiles[0]?.scannedAt).toBe("2026-12-02T00:00:00.000Z");
    } finally {
      store.close();
    }
  });

  it("scanProfile against a dead endpoint fails with a typed PROVIDER_ERROR (never a fake list)", async () => {
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      await expect(core.scanProfile({ baseUrl: "http://127.0.0.1:9/v1" })).rejects.toMatchObject({
        code: "PROVIDER_ERROR",
      });
    } finally {
      store.close();
    }
  });

  it("profile validation caps the model list and refuses duplicate ids and apiKey fields", async () => {
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      // v1.7 raised the cap from 200 to 1000 so a scan keeps EVERY model
      // a large catalog (e.g. OpenRouter) reports; the cap still exists.
      const tooMany = Array.from({ length: 1001 }, (_, i) => ({ id: `m${i}`, enabled: true }));
      expect(() =>
        core.setSettings({
          "provider.profiles": JSON.stringify([
            {
              id: "p1",
              name: "X",
              baseUrl: "http://127.0.0.1:1/v1",
              models: tooMany,
              scannedAt: null,
            },
          ]),
        }),
      ).toThrowError(/1000/);
      expect(() =>
        core.setSettings({
          "provider.profiles": JSON.stringify([
            {
              id: "p1",
              name: "X",
              baseUrl: "http://127.0.0.1:1/v1",
              models: [
                { id: "dup", enabled: true },
                { id: "dup", enabled: false },
              ],
              scannedAt: null,
            },
          ]),
        }),
      ).toThrowError(/duplicate/i);
    } finally {
      store.close();
    }
  });

  it("activating a profile falls back to its first ENABLED model (disabled models are never picked)", async () => {
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      core.setSettings({
        "provider.profiles": JSON.stringify([
          {
            id: "p1",
            name: "Stub",
            baseUrl: "http://127.0.0.1:1234/v1",
            models: [
              { id: "disabled-one", enabled: false },
              { id: "enabled-one", enabled: true },
            ],
            scannedAt: "2026-12-02T00:00:00.000Z",
          },
        ]),
        "provider.model": "disabled-one",
      });
      const view = core.setSettings({ "provider.activeProfileId": "p1" });
      expect(view.model).toBe("enabled-one");
    } finally {
      store.close();
    }
  });

  it("a run on a profile with no scanned models refuses with the honest rescan error", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "x" });
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      await core.openWorkspacePath({ path: ws.root });
      core.setSettings({
        "provider.profiles": JSON.stringify([
          {
            id: "p1",
            name: "Down Server",
            baseUrl: "http://127.0.0.1:9/v1",
            models: [],
            scannedAt: null,
          },
        ]),
        "provider.activeProfileId": "p1",
      });
      expect(() => core.runAgent({ task: "do something" })).toThrowError(
        /No models scanned for provider "Down Server" — rescan/,
      );
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("a run on a profile whose models are all disabled refuses honestly", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "x" });
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      await core.openWorkspacePath({ path: ws.root });
      core.setSettings({
        "provider.profiles": JSON.stringify([
          {
            id: "p1",
            name: "Stub",
            baseUrl: "http://127.0.0.1:1234/v1",
            models: [{ id: "m1", enabled: false }],
            scannedAt: "2026-12-02T00:00:00.000Z",
          },
        ]),
        "provider.activeProfileId": "p1",
      });
      expect(() => core.runAgent({ task: "do something" })).toThrowError(/are disabled/);
    } finally {
      store.close();
      await ws.cleanup();
    }
  });
});

describe("rescan merge semantics (v1.2)", () => {
  it("keeps enabled flags for surviving ids, defaults new ids to enabled, drops vanished ids", () => {
    const existing = [
      { id: "gone", enabled: true },
      { id: "kept-off", enabled: false },
      { id: "kept-on", enabled: true },
    ];
    const merged = mergeScannedModels(existing, ["kept-on", "kept-off", "brand-new"]);
    expect(merged).toEqual([
      { id: "kept-on", enabled: true },
      { id: "kept-off", enabled: false },
      { id: "brand-new", enabled: true },
    ]);
  });
});

describe("DesktopCore v1.2: effort, strict mode, skills settings", () => {
  it("persists ui.effort and safety.strictApprovals; rejects an invalid effort", async () => {
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({ store, baseConfig: baseConfig(":memory:") });
      expect(core.getSettings().effort).toBe("auto");
      expect(core.getSettings().strictApprovals).toBe(false);
      const view = core.setSettings({
        "ui.effort": "high",
        "safety.strictApprovals": "true",
      });
      expect(view.effort).toBe("high");
      expect(view.strictApprovals).toBe(true);
      expect(() => core.setSettings({ "ui.effort": "extreme" })).toThrowError(/ui\.effort/);
    } finally {
      store.close();
    }
  });

  it("listSkills reflects skills.disabled, and appInfo exposes the skills dir", async () => {
    const store = new ForgeStore(":memory:");
    try {
      const core = new DesktopCore({
        store,
        baseConfig: baseConfig(":memory:"),
        skillsDir: defaultSkillsDir(),
      });
      const all = await core.listSkills();
      expect(all).toHaveLength(10);
      expect(all.every((s) => s.enabled)).toBe(true);
      expect(all.find((s) => s.name === "testing-and-qa")?.body).toContain("Testing");
      core.setSettings({ "skills.disabled": JSON.stringify(["testing-and-qa"]) });
      const after = await core.listSkills();
      expect(after.find((s) => s.name === "testing-and-qa")?.enabled).toBe(false);
      expect(after.filter((s) => s.enabled)).toHaveLength(9);
      expect(core.appInfo().skillsDir).toBe(defaultSkillsDir());
    } finally {
      store.close();
    }
  });
});
