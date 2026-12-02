/**
 * Permission model (PRD §5 "Permission-first", FR-06; policy revised by
 * the owner in v1.2 — see src/agent/approval-policy.ts). Every tool
 * declares a risk class. Since v1.2 the approval POLICY decides per call
 * whether an explicit decision is needed: normal work inside the open
 * workspace proceeds without asking, while installs, publishing,
 * privilege escalation, download-and-execute, destructive actions aimed
 * outside the workspace, and any access outside the workspace still
 * require an explicit approval decision delivered through an
 * ApprovalHandler. Strict mode (setting `safety.strictApprovals`)
 * restores the v1.0–v1.1 behaviour of asking for every write/execute.
 * Secret files are refused outright in every mode — no approval, policy
 * decision, or handler can override that.
 */
export type RiskClass = "read" | "write" | "execute" | "meta";

export interface ApprovalRequest {
  /** The tool asking for approval, e.g. "apply_file_edit". */
  tool: string;
  /** Short human-readable summary of the exact action. */
  summary: string;
  /** Optional longer detail (for edits: the unified diff being approved). */
  detail?: string;
  /**
   * Request kind, when it is not an ordinary tool approval. The only
   * special kind today is "outside_access": a file tool asking to touch
   * a path outside the open workspace (v1.2 smart approval policy).
   */
  kind?: string;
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
  propose_file_edit: "read", // computes a diff only; writes nothing itself
  show_diff: "read",
  get_git_status: "read",
  get_git_diff: "read",
  load_skill: "read",
  apply_file_edit: "write",
  create_checkpoint: "write",
  run_command: "execute",
  request_user_approval: "meta",
};

export function riskForTool(name: string): RiskClass {
  return TOOL_RISK[name] ?? "execute"; // unknown tools are treated as most risky
}

/**
 * The strict-mode view of approval: write and execute tools are the ones
 * the smart approval policy (src/agent/approval-policy.ts) may gate.
 * Since v1.2 the policy decides per call whether an actual prompt is
 * needed; in strict mode every call this returns true for does prompt.
 */
export function requiresApproval(name: string): boolean {
  const risk = riskForTool(name);
  return risk === "write" || risk === "execute";
}
