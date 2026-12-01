# ForgeAgent — Security

Threat model, permission rules, and honest limitations for the Milestone
1–3 build. Product-level requirements: PRD §11. Implementation plan:
`IMPLEMENTATION_PLAN.md` §5.

## Threat model

ForgeAgent runs code-adjacent operations on a user's machine at the request of
an AI model. The model, the repository contents, webpages, and command output
are **all untrusted input**. The design assumption is that the model may be
manipulated (prompt injection in a README, a source comment, an issue text) or
simply wrong — so safety is enforced in code, never by asking the model to
behave.

## Enforced controls (implemented and tested in M1–M3)

- **Workspace sandbox (logical, code-enforced).** Workspace root is
  canonicalised with `realpath` at open. Every tool path is resolved and its
  canonical target must remain inside the root. `../` traversal, absolute
  paths outside the root, and symlink escapes are rejected with typed errors
  (`PATH_ESCAPE`, `SYMLINK_ESCAPE`) and covered by adversarial tests.
- **Secret exclusion by default.** `.env*`, `*.key`, `*.pem`, `*.p12`,
  `id_rsa*`, `id_ed25519*`, `credentials*`, `*.secret` are excluded from
  listing, reading, and search — so they cannot reach model context through
  any M2 tool. There is no override flag in M2 (conservative default).
- **Generated-directory exclusion.** `.git`, `node_modules`, `build`,
  `.gradle`, `dist`, `.next`, `out`, `vendor`, `.forgeagent` are not walked.
- **Approval-gated writes.** `apply_file_edit` executes only after an
  explicit approval decision via the `ApprovalHandler`. Denial leaves the
  target file byte-identical (tested). The CLI shows the exact unified diff
  before asking. There is no auto-approve configuration in M2.
- **Stale-edit protection.** A proposal captures the SHA-256 of the file it
  was made against; if the file changed since, `apply_file_edit` refuses
  (`STALE_PROPOSAL`) instead of overwriting user work.
- **Bounded everything.** File reads are size-capped (default 256 KB),
  search results are capped, git output is capped, tool inputs are
  schema-limited. Oversized content is truncated with an explicit marker or
  rejected — never silently swallowed.
- **Safe process spawning.** Git is invoked with `execFile` and argument
  arrays (no shell string interpolation), inside the workspace, with a
  timeout and output cap.
- **No silent cloud.** The provider adapter talks only to the configured
  base URL. Local vs remote is classified and displayed. No fallback path to
  any remote endpoint exists in the code.
- **Secrets hygiene.** API keys come from the environment, are never logged,
  never written to the audit DB, and are redacted if they appear in an error
  message from a server. The repository contains no credentials; `.gitignore`
  excludes `.env` and `*.sqlite`.
- **Auditability.** Every tool call, approval, and denial writes an
  `audit_events` row (tool, ok/failed, bounded secret-free summary).

## Command execution (implemented in Milestone 3, PRD FR-06)

- **Approval for every command.** `run_command` never executes without an
  explicit approval decision. The approval request shows the exact command
  and arguments, the resolved working directory, and the risk
  classification. Denial is a typed `APPROVAL_DENIED` and spawns nothing
  (tested: a denied command's side-effect file never appears).
- **No shell.** Commands spawn with `shell: false`; the command is an
  executable plus an argument array. Shell metacharacters, pipes, and
  redirection in arguments are inert data, never interpreted.
- **Risk classification.** `classifyCommand` flags as **elevated**:
  recursive/forced deletion (`rm -rf/-r/-f`, `del /s /q`, `rmdir /s`,
  `Remove-Item -Recurse/-Force`), disk/format tools (`format`, `mkfs*`,
  `dd`, `diskpart`, `fdisk`, `parted`), privilege escalation (`sudo`,
  `runas`, `su`, `doas`, `pkexec`), shutdown/reboot, credential access
  (naming `.env`, `id_rsa*`, credential stores, or bare `env`/`printenv`/
  `set` environment dumps), destructive git operations (`push`,
  `reset --hard`, `clean -f`, `checkout -- .`, `branch -D`), and network
  uploads (`curl`/`wget` with `-d`/`--data*`/`-T`/`--upload-file`/`-F`/
  `--form`). Elevated is **surfaced, not blocked and never auto-approved**:
  the human sees it in the prompt and in the audit record and decides.
  Plain downloads and package installs (`npm install`) are standard.
- **Sandboxed cwd.** The working directory is resolved through the same
  canonical-path sandbox as file tools; an outside path is `PATH_ESCAPE`
  and nothing runs. (Commands themselves, once approved, run with the
  user's own OS privileges — the sandbox constrains ForgeAgent's file
  tools and the command's starting directory, not what an approved
  command's code chooses to do. Review approvals accordingly.)
- **Environment stripping.** Children receive `process.env` minus every
  variable matching `/KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i`, so
  `FORGEAGENT_API_KEY` and similar values never reach a command or its
  output (tested).
- **Bounds and kill.** Per-stream output caps (64 KB), a default 120 s
  timeout, and cancellation all terminate the **whole process tree**
  (`taskkill /T /F` on Windows, process-group `SIGKILL` on POSIX).
- **Checkpoints exclude secrets.** `create_checkpoint` snapshots only the
  files the workspace lister can see, so secret files and excluded
  directories are never copied into a git checkpoint tree or a backup
  (tested via `git ls-tree`). Git checkpoints use a temporary index file:
  the user's index, HEAD, branch, and working tree are untouched, and
  ForgeAgent **never** auto-commits to a branch, auto-pushes, resets, or
  discards user work (Master Prompt §7).

## Not yet implemented (explicitly, not silently)
- OS credential-store storage for API keys — deferred (plan §10); keys are
  environment-only in M1–M2.
- Approving a *specific external path* (PRD escape hatch) — not implemented;
  outside-workspace access is simply denied in M2.
- Full `.gitignore` parsing — M2 uses the fixed exclusion list above.

## Residual risks and limitations (honest list)

- The sandbox is **logical, not an OS sandbox**: a bug in path validation
  would matter, which is why traversal/symlink cases are regression-tested.
  ForgeAgent should not be run with OS privileges beyond the user's own.
- A user can approve a bad edit or a bad command. The diff-before-apply
  flow, stale checks, exact-command approval prompts, and risk flags
  reduce, but do not eliminate, that risk. Git remains the recovery path.
- Secret exclusion is pattern-based. A secret stored in an unusually named
  file (e.g. `notes.txt` containing a pasted key) is **not** detected —
  users must treat anything readable by a tool as model-visible.
- `node:sqlite` is experimental in Node 24; storage is isolated behind one
  module so it can be replaced without touching tools or agent-core.
- Windows path semantics (junctions, drive-letter casing) are not yet
  verified: the GitHub Actions `windows-latest` job (typecheck + tests on
  every push, once the repo is pushed) is the planned verification route,
  with packaging in Milestone 5. Until CI has run there, treat Windows
  behaviour as unverified.
- Prompt injection cannot be "solved"; the mitigation is structural: injected
  text can only ever *request* tool calls that still pass schema, policy,
  sandbox, and — for writes — human approval.

## Safe-use guidance

- Open only workspaces you intend the agent to see; everything readable in
  the workspace should be considered model-visible.
- Review every diff before approving. Deny anything you do not recognise.
- Prefer a local model endpoint. If you configure a remote endpoint,
  understand that workspace content you let tools read will be sent to it.
- Keep the audit DB (`~/.forgeagent/forgeagent.sqlite`) private; it contains
  metadata about your projects (paths, tool names, timestamps).
