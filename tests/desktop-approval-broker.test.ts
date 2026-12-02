import { describe, expect, it } from "vitest";
import { ApprovalBroker } from "../src/desktop/approval-broker.js";
import type { ApprovalRequestPush } from "../src/desktop/shared/ipc-types.js";

describe("ApprovalBroker", () => {
  it("resolves true when the user approves, and pushes the request to the renderer", async () => {
    const pushed: ApprovalRequestPush[] = [];
    const broker = new ApprovalBroker((req) => pushed.push(req));
    const decision = broker.handler({
      tool: "run_command",
      summary: "Run command: echo hi",
      detail: "Command: echo hi",
    });
    expect(pushed).toHaveLength(1);
    expect(pushed[0]?.tool).toBe("run_command");
    expect(pushed[0]?.summary).toContain("echo hi");
    expect(broker.pendingCount).toBe(1);
    expect(broker.respond(pushed[0]?.approvalId ?? "", true)).toBe(true);
    await expect(decision).resolves.toBe(true);
    expect(broker.pendingCount).toBe(0);
  });

  it("resolves false when the user rejects", async () => {
    const pushed: ApprovalRequestPush[] = [];
    const broker = new ApprovalBroker((req) => pushed.push(req));
    const decision = broker.handler({ tool: "apply_file_edit", summary: "Modify file a.txt" });
    expect(broker.respond(pushed[0]?.approvalId ?? "", false)).toBe(true);
    await expect(decision).resolves.toBe(false);
  });

  it("denies immediately when no renderer is attached (never auto-approves)", async () => {
    const broker = new ApprovalBroker();
    await expect(broker.handler({ tool: "run_command", summary: "Run: x" })).resolves.toBe(false);
    expect(broker.pendingCount).toBe(0);
  });

  it("denyAll resolves every pending request as denied (window close / cancel)", async () => {
    const broker = new ApprovalBroker(() => {});
    const d1 = broker.handler({ tool: "run_command", summary: "one" });
    const d2 = broker.handler({ tool: "create_checkpoint", summary: "two" });
    expect(broker.pendingCount).toBe(2);
    expect(broker.denyAll()).toBe(2);
    await expect(d1).resolves.toBe(false);
    await expect(d2).resolves.toBe(false);
    expect(broker.pendingCount).toBe(0);
  });

  it("ignores unknown or already-answered approval ids", async () => {
    const pushed: ApprovalRequestPush[] = [];
    const broker = new ApprovalBroker((req) => pushed.push(req));
    expect(broker.respond("no-such-id", true)).toBe(false);
    const decision = broker.handler({ tool: "run_command", summary: "Run: x" });
    const id = pushed[0]?.approvalId ?? "";
    expect(broker.respond(id, true)).toBe(true);
    expect(broker.respond(id, false)).toBe(false); // already answered
    await expect(decision).resolves.toBe(true);
  });

  it("denies (does not hang) when the push channel itself throws", async () => {
    const broker = new ApprovalBroker(() => {
      throw new Error("renderer gone");
    });
    await expect(broker.handler({ tool: "run_command", summary: "Run: x" })).resolves.toBe(false);
    expect(broker.pendingCount).toBe(0);
  });
});
