import { symlink } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ForgeError } from "../src/shared/errors.js";
import { isSecretPath, resolveInsideWorkspace } from "../src/workspace/paths.js";
import { Workspace } from "../src/workspace/workspace.js";
import { makeTempWorkspace } from "./helpers.js";

describe("path sandbox", () => {
  it("rejects ../ traversal out of the workspace", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "hello" });
    try {
      expect(() => resolveInsideWorkspace(ws.root, "../outside.txt")).toThrowError(ForgeError);
      try {
        resolveInsideWorkspace(ws.root, "../outside.txt");
      } catch (err) {
        expect((err as ForgeError).code).toBe("PATH_ESCAPE");
      }
    } finally {
      await ws.cleanup();
    }
  });

  it("rejects an absolute path outside the workspace", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "hello" });
    const outside = await makeTempWorkspace({ "secret-data.txt": "x" });
    try {
      expect(() =>
        resolveInsideWorkspace(ws.root, join(outside.root, "secret-data.txt")),
      ).toThrowError(ForgeError);
    } finally {
      await ws.cleanup();
      await outside.cleanup();
    }
  });

  it("rejects a symlink inside the workspace that points outside", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "hello" });
    const outside = await makeTempWorkspace({ "target.txt": "outside-data" });
    try {
      await symlink(join(outside.root, "target.txt"), join(ws.root, "link.txt"));
      const workspace = await Workspace.open(ws.root);
      await expect(workspace.readFile("link.txt")).rejects.toMatchObject({
        code: "SYMLINK_ESCAPE",
      });
    } finally {
      await ws.cleanup();
      await outside.cleanup();
    }
  });

  it("allows normal in-workspace paths, including new files in subfolders", async () => {
    const ws = await makeTempWorkspace({ "src/a.txt": "hello" });
    try {
      const existing = resolveInsideWorkspace(ws.root, "src/a.txt");
      expect(existing.rel).toBe("src/a.txt");
      const fresh = resolveInsideWorkspace(ws.root, "src/new-file.txt");
      expect(fresh.rel).toBe("src/new-file.txt");
    } finally {
      await ws.cleanup();
    }
  });
});

describe("secret path detection", () => {
  it("flags env files, keys, and credentials", () => {
    for (const p of [
      ".env",
      ".env.local",
      "config/.env.production",
      "certs/server.key",
      "certs/server.pem",
      "id_rsa",
      "home/id_ed25519.pub",
      "credentials",
      "aws/credentials.json",
      "app.secret",
    ]) {
      expect(isSecretPath(p), p).toBe(true);
    }
  });

  it("does not flag ordinary source files", () => {
    for (const p of ["src/index.ts", "README.md", "package.json", "src/env-utils.ts"]) {
      expect(isSecretPath(p), p).toBe(false);
    }
  });
});
