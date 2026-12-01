import { describe, expect, it } from "vitest";
import { Workspace } from "../src/workspace/workspace.js";
import { makeTempWorkspace } from "./helpers.js";

describe("workspace listing and reading", () => {
  it("lists files but excludes generated dirs and secret files", async () => {
    const ws = await makeTempWorkspace({
      "src/index.ts": "export const x = 1;",
      "node_modules/pkg/index.js": "module.exports = {};",
      ".git/HEAD": "ref: refs/heads/main",
      ".env": "API_KEY=should-never-appear",
      "certs/server.key": "-----BEGIN KEY-----",
      "README.md": "# hi",
    });
    try {
      const workspace = await Workspace.open(ws.root);
      const { entries } = await workspace.listFiles();
      const paths = entries.map((e) => e.path);
      expect(paths).toContain("src/index.ts");
      expect(paths).toContain("README.md");
      expect(paths.some((p) => p.includes("node_modules"))).toBe(false);
      expect(paths.some((p) => p.includes(".git"))).toBe(false);
      expect(paths.some((p) => p.endsWith(".env"))).toBe(false);
      expect(paths.some((p) => p.endsWith(".key"))).toBe(false);
    } finally {
      await ws.cleanup();
    }
  });

  it("refuses to read a secret file", async () => {
    const ws = await makeTempWorkspace({ ".env": "TOKEN=abc" });
    try {
      const workspace = await Workspace.open(ws.root);
      await expect(workspace.readFile(".env")).rejects.toMatchObject({ code: "SECRET_FILE" });
    } finally {
      await ws.cleanup();
    }
  });

  it("reads a normal file and truncates oversized reads", async () => {
    const big = "x".repeat(5000);
    const ws = await makeTempWorkspace({ "big.txt": big, "small.txt": "tiny" });
    try {
      const workspace = await Workspace.open(ws.root);
      const small = await workspace.readFile("small.txt");
      expect(small.content).toBe("tiny");
      expect(small.truncated).toBe(false);
      const truncated = await workspace.readFile("big.txt", 100);
      expect(truncated.truncated).toBe(true);
      expect(truncated.content.length).toBe(100);
      expect(truncated.bytes).toBe(5000);
    } finally {
      await ws.cleanup();
    }
  });

  it("reports NOT_FOUND for a missing file", async () => {
    const ws = await makeTempWorkspace({});
    try {
      const workspace = await Workspace.open(ws.root);
      await expect(workspace.readFile("nope.txt")).rejects.toMatchObject({ code: "NOT_FOUND" });
    } finally {
      await ws.cleanup();
    }
  });
});

describe("workspace search", () => {
  it("finds content matches with line numbers", async () => {
    const ws = await makeTempWorkspace({
      "src/a.ts": "line one\nconst needle = true;\nline three",
      "src/b.ts": "nothing here",
    });
    try {
      const workspace = await Workspace.open(ws.root);
      const r = await workspace.searchFiles("NEEDLE");
      expect(r.matches.length).toBe(1);
      expect(r.matches[0]).toMatchObject({ path: "src/a.ts", line: 2 });
    } finally {
      await ws.cleanup();
    }
  });

  it("never searches secret files", async () => {
    const ws = await makeTempWorkspace({
      ".env": "HIDDEN_MARKER=1",
      "src/a.ts": "const a = 1;",
    });
    try {
      const workspace = await Workspace.open(ws.root);
      const r = await workspace.searchFiles("HIDDEN_MARKER");
      expect(r.matches.length).toBe(0);
    } finally {
      await ws.cleanup();
    }
  });
});

describe("manifest detection", () => {
  it("detects a Node project from package.json", async () => {
    const ws = await makeTempWorkspace({ "package.json": '{"name":"demo"}' });
    try {
      const workspace = await Workspace.open(ws.root);
      const r = await workspace.readManifests();
      expect(r.projectTypes).toContain("node");
      expect(r.manifests[0]?.path).toBe("package.json");
    } finally {
      await ws.cleanup();
    }
  });
});
