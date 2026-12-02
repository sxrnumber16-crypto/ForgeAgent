/**
 * Hard bounds applied everywhere (PRD §12: bounded file sizes, context sizes,
 * command output, and agent iterations). Nothing in ForgeAgent reads, returns,
 * or stores unbounded data.
 */
export const LIMITS = {
  /** Max bytes returned by read_file (files larger than this are truncated). */
  maxReadBytes: 256 * 1024,
  /** Max bytes of a single file that search_files will scan. */
  maxSearchFileBytes: 512 * 1024,
  /** Max matches returned by one search. */
  maxSearchResults: 100,
  /** Max characters of a single search match line. */
  maxSearchLineChars: 200,
  /** Max entries returned by one list_files call. */
  maxListEntries: 5000,
  /** Max characters of a unified diff returned by propose/show_diff. */
  maxDiffChars: 20_000,
  /** Max bytes of git output returned by the git tools. */
  maxGitOutputBytes: 64 * 1024,
  /** Max characters of new content accepted by propose_file_edit. */
  maxEditContentChars: 512 * 1024,
  /** Timeout for git subprocesses. */
  gitTimeoutMs: 10_000,
  /** Default timeout for one run_command execution. */
  commandTimeoutMs: 120_000,
  /** Max bytes captured from each of a command's stdout and stderr. */
  maxCommandOutputBytes: 64 * 1024,
  /** Max consecutive failed check runs before the repair loop stops. */
  maxRepairAttempts: 3,
  /** Max files included in one create_checkpoint snapshot. */
  maxCheckpointFiles: 2_000,
  /** Max total bytes copied by a backup (non-git) checkpoint. */
  maxCheckpointBytes: 64 * 1024 * 1024,
  /** Timeout for one provider HTTP request. */
  providerTimeoutMs: 60_000,
  /** Default cap on agent loop iterations. */
  maxAgentIterations: 12,
  /** Max characters stored in one audit event's detail JSON. */
  maxAuditDetailChars: 2_000,
  /** Max characters of a skill body returned by one load_skill call. */
  maxSkillBodyChars: 24 * 1024,
} as const;

export function truncateText(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  return { text: text.slice(0, maxChars) + "\n…[truncated]", truncated: true };
}
