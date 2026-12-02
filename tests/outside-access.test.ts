import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  approveAllApprovals,
  denyAllApprovals,
  type ApprovalRequest,
} from "../src/policy/policy.js";
import { getTool } from "../src/tools/registry.js";
import { runTool } from "../src/tools/types.js";
import { makeContext, makeTempWorkspace } from "./helpers.js";

function mustTool(name: string) {
  const t = getTool(name);
  if (!t) throw new Error(`tool missing: ${name}`);
  return t;
}

describe("outside-access approvals (v1.2)", () => {
  it("grant: read_file outside the workspace returns the content after one outside_access approval", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "inside" });
    const outside = await makeTempWorkspace({ "note.txt": "outside-data" });
    const seen: ApprovalRequest[] = [];
    const recording = async (req: ApprovalRequest): Promise<boolean> => {
      seen.push(req);
      return true;
    };
    const { ctx, store } = await makeContext(ws.root, recording);
    try {
      const r = await runTool(mustTool("read_file"), ctx, {
        path: join(outside.root, "note.txt"),
      });
      expect(r.ok).toBe(true);
      if (r.ok) expect((r.data as { content: string }).content).toBe("outside-data");
      expect(seen).toHaveLength(1);
      expect(seen[0]?.kind).toBe("outside_access");
      expect(seen[0]?.tool).toBe("outside_access");
      expect(seen[0]?.detail).toContain("Access: read");
      expect(seen[0]?.detail).toContain("note.txt");
      // The decision is audited as a user decision.
      const audit = store.listAudit(ctx.sessionId);
      const ev = audit.find((e) => e.kind === "approval" && e.tool === "outside_access");
      expect(ev?.ok).toBe(true);
      const detail = JSON.parse(ev?.detail ?? "{}") as { decision?: string; granted?: boolean };
      expect(detail.decision).toBe("user");
      expect(detail.granted).toBe(true);
    } finally {
      store.close();
      await ws.cleanup();
      await outside.cleanup();
    }
  });

  it("refusal: read_file outside the workspace is blocked and reads nothing", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "inside" });
    const outside = await makeTempWorkspace({ "note.txt": "outside-data" });
    const { ctx, store } = await makeContext(ws.root, denyAllApprovals);
    try {
      const r = await runTool(mustTool("read_file"), ctx, {
        path: join(outside.root, "note.txt"),
      });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("APPROVAL_DENIED");
      const audit = store.listAudit(ctx.sessionId);
      const ev = audit.find((e) => e.kind === "approval" && e.tool === "outside_access");
      expect(ev?.ok).toBe(false);
    } finally {
      store.close();
      await ws.cleanup();
      await outside.cleanup();
    }
  });

  it("grant: list_files outside the workspace lists its entries (secrets never listed)", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "inside" });
    const outside = await makeTempWorkspace({ "note.txt": "x", ".env": "SECRET=1" });
    const { ctx, store } = await makeContext(ws.root, approveAllApprovals);
    try {
      const r = await runTool(mustTool("list_files"), ctx, { path: outside.root });
      expect(r.ok).toBe(true);
      if (r.ok) {
        const paths = (r.data as { entries: Array<{ path: string }> }).entries.map((e) => e.path);
        expect(paths.some((p) => p.endsWith("note.txt"))).toBe(true);
        expect(paths.some((p) => p.endsWith(".env"))).toBe(false);
      }
    } finally {
      store.close();
      await ws.cleanup();
      await outside.cleanup();
    }
  });

  it("grant: an outside write asks ONCE (at propose) and apply then writes the file", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "inside" });
    const outside = await makeTempWorkspace({});
    const seen: ApprovalRequest[] = [];
    const recording = async (req: ApprovalRequest): Promise<boolean> => {
      seen.push(req);
      return true;
    };
    const { ctx, store } = await makeContext(ws.root, recording);
    try {
      const target = join(outside.root, "created.txt");
      const proposal = await runTool(mustTool("propose_file_edit"), ctx, {
        path: target,
        newContent: "written outside\n",
      });
      expect(proposal.ok).toBe(true);
      if (!proposal.ok) return;
      const applied = await runTool(mustTool("apply_file_edit"), ctx, {
        proposalId: (proposal.data as { proposalId: string }).proposalId,
      });
      expect(applied.ok).toBe(true);
      expect(await readFile(target, "utf8")).toBe("written outside\n");
      const outsideAsks = seen.filter((r) => r.kind === "outside_access");
      expect(outsideAsks).toHaveLength(1);
      expect(outsideAsks[0]?.detail).toContain("Access: write");
      // Nothing leaked into the workspace itself.
      await expect(stat(join(ws.root, "created.txt"))).rejects.toThrow();
    } finally {
      store.close();
      await ws.cleanup();
      await outside.cleanup();
    }
  });

  it("secret files outside are refused even when outside access would be approved", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "inside" });
    const outside = await makeTempWorkspace({
      ".env": "API_KEY=canary",
      id_rsa: "canary-key",
      "cert.pem": "canary-cert",
    });
    const { ctx, store } = await makeContext(ws.root, approveAllApprovals);
    try {
      for (const name of [".env", "id_rsa", "cert.pem"]) {
        const r = await runTool(mustTool("read_file"), ctx, {
          path: join(outside.root, name),
        });
        expect(r.ok, name).toBe(false);
        if (!r.ok) expect(r.error.code, name).toBe("SECRET_FILE");
      }
      const prop = await runTool(mustTool("propose_file_edit"), ctx, {
        path: join(outside.root, ".env"),
        newContent: "pwned",
      });
      expect(prop.ok).toBe(false);
      if (!prop.ok) expect(prop.error.code).toBe("SECRET_FILE");
      // No approval was ever requested for a secret: the refusal is absolute.
      const audit = store.listAudit(ctx.sessionId);
      expect(audit.some((e) => e.tool === "outside_access")).toBe(false);
    } finally {
      store.close();
      await ws.cleanup();
      await outside.cleanup();
    }
  });
});
