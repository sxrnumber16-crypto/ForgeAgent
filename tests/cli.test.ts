import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli, type CliIo } from "../src/cli/cli.js";
import { makeTempWorkspace } from "./helpers.js";

function captureIo(promptApproval?: CliIo["promptApproval"]): {
  io: CliIo;
  out: string[];
  err: string[];
} {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    isTty: false,
    ...(promptApproval ? { promptApproval } : {}),
  };
  return { io, out, err };
}

describe("CLI (non-interactive)", () => {
  it("lists a workspace as JSON", async () => {
    const ws = await makeTempWorkspace({ "src/index.ts": "export {};" });
    const { io, out } = captureIo();
    try {
      const code = await runCli(["list", ws.root, "--db", join(ws.root, "audit.sqlite")], io);
      expect(code).toBe(0);
      const parsed = JSON.parse(out.join("\n")) as {
        ok: boolean;
        data: { entries: Array<{ path: string }> };
      };
      expect(parsed.ok).toBe(true);
      expect(parsed.data.entries.map((e) => e.path)).toContain("src/index.ts");
    } finally {
      await ws.cleanup();
    }
  });

  it("edit flow: prints a diff, applies after approval via the prompt handler", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "mode: old\n" });
    const { io, out } = captureIo(async () => true);
    try {
      const code = await runCli(
        [
          "edit",
          ws.root,
          "a.txt",
          "--replace",
          "old",
          "--with",
          "new",
          "--db",
          join(ws.root, "audit.sqlite"),
        ],
        io,
      );
      expect(code).toBe(0);
      expect(out.join("\n")).toContain("-mode: old");
      expect(out.join("\n")).toContain("+mode: new");
      expect(await readFile(join(ws.root, "a.txt"), "utf8")).toBe("mode: new\n");
    } finally {
      await ws.cleanup();
    }
  });

  it("edit flow: denial via the prompt handler leaves the file unchanged", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "mode: old\n" });
    const { io } = captureIo(async () => false);
    try {
      const code = await runCli(
        [
          "edit",
          ws.root,
          "a.txt",
          "--replace",
          "old",
          "--with",
          "new",
          "--db",
          join(ws.root, "audit.sqlite"),
        ],
        io,
      );
      expect(code).toBe(1);
      expect(await readFile(join(ws.root, "a.txt"), "utf8")).toBe("mode: old\n");
    } finally {
      await ws.cleanup();
    }
  });

  it("test-connection honestly reports failure when no model endpoint exists", async () => {
    const { io, out } = captureIo();
    const prevUrl = process.env["FORGEAGENT_PROVIDER_URL"];
    process.env["FORGEAGENT_PROVIDER_URL"] = "http://127.0.0.1:1/v1";
    try {
      const code = await runCli(["test-connection"], io);
      expect(code).toBe(1);
      const report = JSON.parse(out.join("\n")) as { ok: boolean };
      expect(report.ok).toBe(false);
    } finally {
      if (prevUrl === undefined) delete process.env["FORGEAGENT_PROVIDER_URL"];
      else process.env["FORGEAGENT_PROVIDER_URL"] = prevUrl;
    }
  });
});
