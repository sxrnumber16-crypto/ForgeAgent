import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { LIMITS } from "../src/shared/limits.js";
import { getTool } from "../src/tools/registry.js";
import { runTool } from "../src/tools/types.js";
import { makeContext, makeTempWorkspace } from "./helpers.js";

function mustTool(name: string) {
  const t = getTool(name);
  if (!t) throw new Error(`tool missing: ${name}`);
  return t;
}

const FILE_COUNT = 1500;
const RARE_TOKEN = "PERF_SANITY_RARE_TOKEN_7f3a";

/**
 * Large-project sanity (PRD §12, Phase 4): ~1,500 small files across
 * nested directories. Assertions are about BEHAVIOUR — caps honoured,
 * counts right, results bounded — never about wall-clock timings, which
 * vary wildly between CI machines. The generous per-test timeout exists
 * only so a slow runner doesn't flake the suite.
 */
describe("large-project sanity (~1500 files)", () => {
  async function makeBigWorkspace() {
    const ws = await makeTempWorkspace({
      "package.json": JSON.stringify({ name: "big-fixture", version: "0.0.0" }),
    });
    const writes: Array<Promise<void>> = [];
    let n = 0;
    for (let d = 0; d < 10; d++) {
      for (let s = 0; s < 5; s++) {
        for (let f = 0; f < 30; f++) {
          n++;
          const rel = `mod${d}/sub${s}/file${f}.ts`;
          const content =
            n === 777
              ? `// fixture ${n}\n// ${RARE_TOKEN}\n`
              : `// fixture ${n}\nexport const v${n} = ${n};\n`;
          const abs = join(ws.root, rel);
          writes.push(mkdir(dirname(abs), { recursive: true }).then(() => writeFile(abs, content)));
        }
      }
    }
    await Promise.all(writes);
    return ws;
  }

  it("list_files completes, counts the tree, and honours the entry cap", async () => {
    const ws = await makeBigWorkspace();
    const { ctx, store } = await makeContext(ws.root);
    try {
      const full = await runTool(mustTool("list_files"), ctx, {});
      expect(full.ok).toBe(true);
      if (!full.ok) return;
      const d = full.data as {
        entries: Array<{ path: string; type: string }>;
        truncated: boolean;
      };
      const files = d.entries.filter((e) => e.type === "file");
      expect(files.length).toBe(FILE_COUNT + 1); // + package.json
      expect(d.entries.length).toBeLessThanOrEqual(LIMITS.maxListEntries);
      expect(d.truncated).toBe(false);

      const capped = await runTool(mustTool("list_files"), ctx, { maxEntries: 100 });
      expect(capped.ok).toBe(true);
      if (!capped.ok) return;
      const dc = capped.data as { entries: unknown[]; truncated: boolean };
      expect(dc.entries.length).toBeLessThanOrEqual(100);
      expect(dc.truncated).toBe(true);
    } finally {
      store.close();
      await ws.cleanup();
    }
  }, 120_000);

  it("search_files finds the one rare token and stays bounded", async () => {
    const ws = await makeBigWorkspace();
    const { ctx, store } = await makeContext(ws.root);
    try {
      const r = await runTool(mustTool("search_files"), ctx, { query: RARE_TOKEN });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const d = r.data as {
        matches: Array<{ path: string }>;
        filesScanned: number;
        truncated: boolean;
      };
      expect(d.matches).toHaveLength(1);
      expect(d.matches[0]?.path).toBe("mod5/sub0/file26.ts");
      expect(d.filesScanned).toBeGreaterThanOrEqual(FILE_COUNT);
      expect(d.truncated).toBe(false);
    } finally {
      store.close();
      await ws.cleanup();
    }
  }, 120_000);

  it("read_project_manifest works on the large tree", async () => {
    const ws = await makeBigWorkspace();
    const { ctx, store } = await makeContext(ws.root);
    try {
      const r = await runTool(mustTool("read_project_manifest"), ctx, {});
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const d = r.data as { projectTypes: string[]; manifests: Array<{ path: string }> };
      expect(d.projectTypes).toContain("node");
      expect(d.manifests.map((m) => m.path)).toContain("package.json");
    } finally {
      store.close();
      await ws.cleanup();
    }
  }, 120_000);
});
