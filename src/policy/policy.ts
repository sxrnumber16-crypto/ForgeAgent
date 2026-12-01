/**
 * Permission model (PRD §5 "Permission-first", FR-06). Every tool declares a
 * risk class; write and execute operations require an explicit approval
 * decision delivered through an ApprovalHandler. There is no code path that
 * approves silently: a handler must exist and must return true.
 */
export type RiskClass = "read" | "write" | "execute" | "meta";

export interface ApprovalRequest {
  /** The tool asking for approval, e.g. "apply_file_edit". */
  tool: string;
  /** Short human-readable summary of the exact action. */
  summary: string;
  /** Optional longer detail (for edits: the unified diff being approved). */
  detail?: string;
}

export type ApprovalHandler = (req: ApprovalRequest) => Promise<boolean>;

/** Default handler: denies everything. Safe when no UI is attached. */
export const denyAllApprovals: ApprovalHandler = async () => false;

/**
 * Approves everything. ONLY for contexts where the user has explicitly
 * approved the specific invocation themselves (the CLI's `--yes` flag, or a
 * test that states its intent). Never use as a default.
 */
export const approveAllApprovals: ApprovalHandler = async () => true;

const TOOL_RISK: Record<string, RiskClass> = {
  list_files: "read",
  read_file: "read",
  search_files: "read",
  read_project_manifest: "read",
  propose_file_edit: "read", // computes a diff only; writes nothing
  show_diff: "read",
  get_git_status: "read",
  get_git_diff: "read",
  apply_file_edit: "write",
  create_checkpoint: "write",
  run_command: "execute",
  request_user_approval: "meta",
};

export function riskForTool(name: string): RiskClass {
  return TOOL_RISK[name] ?? "execute"; // unknown tools are treated as most risky
}

export function requiresApproval(name: string): boolean {
  const risk = riskForTool(name);
  return risk === "write" || risk === "execute";
}
