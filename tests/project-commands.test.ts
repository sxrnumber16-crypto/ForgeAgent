import { describe, expect, it } from "vitest";
import { detectCheckCommands } from "../src/agent-core/project-commands.js";
import { Workspace } from "../src/workspace/workspace.js";
import { makeTempWorkspace } from "./helpers.js";

describe("detectCheckCommands", () => {
  it("suggests npm run for test/build/typecheck scripts, in order", async () => {
    const ws = await makeTempWorkspace({
      "package.json": JSON.stringify({
        name: "demo",
        scripts: { lint: "eslint .", typecheck: "tsc", build: "tsc -b", test: "vitest" },
      }),
    });
    try {
      const workspace = await Workspace.open(ws.root);
      const cmds = await detectCheckCommands(workspace);
      expect(cmds.map((c) => c.label)).toEqual([
        "npm run test",
        "npm run build",
        "npm run typecheck",
      ]);
      expect(cmds.map((c) => c.kind)).toEqual(["test", "build", "typecheck"]);
      expect(cmds[0]).toMatchObject({ command: "npm", args: ["run", "test"] });
    } finally {
      await ws.cleanup();
    }
  });

  it("suggests only the scripts that exist", async () => {
    const ws = await makeTempWorkspace({
      "package.json": JSON.stringify({ scripts: { test: "node test.js" } }),
    });
    try {
      const workspace = await Workspace.open(ws.root);
      const cmds = await detectCheckCommands(workspace);
      expect(cmds).toHaveLength(1);
      expect(cmds[0]?.label).toBe("npm run test");
    } finally {
      await ws.cleanup();
    }
  });

  it("detects pytest from pyproject.toml or pytest.ini", async () => {
    const a = await makeTempWorkspace({ "pyproject.toml": "[project]\nname='x'\n" });
    const b = await makeTempWorkspace({ "pytest.ini": "[pytest]\n" });
    try {
      for (const root of [a.root, b.root]) {
        const workspace = await Workspace.open(root);
        const cmds = await detectCheckCommands(workspace);
        expect(cmds).toEqual([{ kind: "test", command: "pytest", args: [], label: "pytest" }]);
      }
    } finally {
      await a.cleanup();
      await b.cleanup();
    }
  });

  it("detects cargo test from Cargo.toml", async () => {
    const ws = await makeTempWorkspace({ "Cargo.toml": "[package]\nname='x'\n" });
    try {
      const workspace = await Workspace.open(ws.root);
      const cmds = await detectCheckCommands(workspace);
      expect(cmds).toEqual([
        { kind: "test", command: "cargo", args: ["test"], label: "cargo test" },
      ]);
    } finally {
      await ws.cleanup();
    }
  });

  it("returns no suggestions for an unrecognised project", async () => {
    const ws = await makeTempWorkspace({ "readme.txt": "nothing here" });
    try {
      const workspace = await Workspace.open(ws.root);
      await expect(detectCheckCommands(workspace)).resolves.toEqual([]);
    } finally {
      await ws.cleanup();
    }
  });
});
