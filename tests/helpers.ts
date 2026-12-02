import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { approveAllApprovals, type ApprovalHandler } from "../src/policy/policy.js";
import { ForgeStore } from "../src/storage/db.js";
import { ProposalStore } from "../src/tools/proposals.js";
import type { ToolContext } from "../src/tools/types.js";
import { Workspace } from "../src/workspace/workspace.js";

export interface TempWorkspace {
  root: string;
  cleanup: () => Promise<void>;
}

/** Creates a real temp directory populated with the given relative files. */
export async function makeTempWorkspace(
  files: Record<string, string> = {},
): Promise<TempWorkspace> {
  const root = await mkdtemp(join(tmpdir(), "forgeagent-test-"));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content, "utf8");
  }
  return {
    root,
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

export interface TestContext {
  ctx: ToolContext;
  store: ForgeStore;
}

export interface MakeContextOptions {
  /** v1.2: Strict mode — every edit and command asks (pre-v1.2 behaviour). */
  strictApprovals?: boolean;
  /** v1.2: skills directory for the load_skill tool / system manifest. */
  skillsDir?: string;
  disabledSkills?: string[];
}

/** Builds a ToolContext over a real workspace with an in-memory audit DB. */
export async function makeContext(
  root: string,
  approvals: ApprovalHandler = approveAllApprovals,
  opts: MakeContextOptions = {},
): Promise<TestContext> {
  const workspace = await Workspace.open(root);
  const store = new ForgeStore(":memory:");
  const sessionId = store.createSession(workspace.root, "test");
  const ctx: ToolContext = {
    workspace,
    store,
    sessionId,
    approvals,
    proposals: new ProposalStore(),
    policy: { strictApprovals: opts.strictApprovals ?? false },
    ...(opts.skillsDir
      ? { skills: { dir: opts.skillsDir, disabled: new Set(opts.disabledSkills ?? []) } }
      : {}),
  };
  return { ctx, store };
}
