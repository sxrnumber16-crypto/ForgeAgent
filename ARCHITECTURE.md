# ForgeAgent — Architecture

Companion to `IMPLEMENTATION_PLAN.md` (decisions and rationale live there;
this file describes what the code actually looks like).

## Module map

```
src/
  shared/      errors.ts (ForgeError + error codes), config.ts, logger.ts, limits.ts
  providers/   types.ts (ModelProvider), openai-compatible.ts, mock.ts
  workspace/   paths.ts (canonical sandbox), workspace.ts (list/read/search/manifest), diff.ts
  policy/      policy.ts (risk classes, ApprovalHandler contract)
  git/         git.ts (status/diff via execFile with argument arrays)
  storage/     db.ts (node:sqlite wrapper, migrations, audit/session API)
  tools/       types.ts, registry.ts, and one file per tool
  agent-core/  agent.ts (bounded tool loop with cancellation + repair bound),
               project-commands.ts (check-command detection)
  cli/         cli.ts (argument parsing + commands), main.ts (entry, shebang)
tests/         vitest suites mirroring the modules above
```

## Data flow (one agent turn)

```
user task ─► agent-core ─► provider.complete() ─► text ─► final report
                              │
                              └► tool call ─► zod validate ─► policy check
                                              ─► approval (if write/execute)
                                              ─► tool.execute()
                                              ─► audit event (SQLite)
                                              ─► structured result ─► back to model
```

The loop is bounded by `maxIterations` and an `AbortSignal`; it stops on a
final text answer, the iteration cap, cancellation, a policy denial, or a
provider error — and the final report distinguishes completed / failed /
not-run work (Master Prompt §5).

## Command runner (Milestone 3)

`tools/run-command.ts` executes with `child_process.spawn` and
`shell: false` — the command is an executable name/path and arguments are
a separate array, so shell metacharacters are never interpreted. Design
points:

- **Approval first.** Every command goes through the `ApprovalHandler`;
  the request shows the exact command line, the sandbox-resolved cwd, and
  the risk classification from `classifyCommand` (standard/elevated +
  reasons). Denial ⇒ typed `APPROVAL_DENIED`, nothing spawns.
- **Environment stripping.** The child environment is built from
  `process.env` minus every variable whose name matches
  `/KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i`, so provider API keys can never
  leak into a child process or its captured output.
- **Bounds.** stdout/stderr are captured separately, each capped at
  `LIMITS.maxCommandOutputBytes` with explicit truncated flags (the pipes
  keep draining so the child never blocks on a full buffer). The timeout
  (default `LIMITS.commandTimeoutMs`) and the caller's `AbortSignal` share
  one kill path: `taskkill /T /F` on Windows; on POSIX the child is
  spawned `detached` and its whole process group gets `SIGKILL`.
- **Results are data.** A non-zero exit code or a timeout returns a
  structured result (`exitCode`, `timedOut`, durations, capped output),
  not a thrown error — the repair loop and the model need the real output.

## Checkpoints (Milestone 3)

`tools/create-checkpoint.ts` snapshots the files the workspace lister can
see — which by construction excludes secret files and generated
directories.

- **Git workspaces:** files are staged into a *temporary* `GIT_INDEX_FILE`
  (`git add -f`, chunked), then `git write-tree` + `git commit-tree` create
  a commit that is referenced only by
  `refs/forgeagent/checkpoints/<id>`. The user's index, HEAD, current
  branch, and working tree are never touched. Restore is an explicit,
  user-run git command (see README).
- **Non-git workspaces:** files are copied to
  `.forgeagent/checkpoints/<id>/files/` with a `manifest.json` recording
  each file's size and SHA-256, bounded by `LIMITS.maxCheckpointFiles` and
  `LIMITS.maxCheckpointBytes`; exceeding a bound removes the partial copy
  and returns a typed error.

## Repair loop (Milestone 3)

`agent-core/project-commands.ts` detects check commands from project
evidence only (package.json `test`/`build`/`typecheck` scripts → `npm
run …`; else `pytest` for pyproject.toml/pytest.ini; else `cargo test`).
The agent loop counts consecutive failed `run_command` results; a clean
exit-0 resets the counter, and one failure beyond
`LIMITS.maxRepairAttempts` stops the run with `stopReason:
"repair_limit"`. Every `AgentResult` carries a `checks` summary
(`passed` only after a real exit code 0, `failed`, or `not_run`).

## Invariants

1. **No file access outside `workspace/paths.ts` checks.** Every tool path is
   canonicalised and proven inside the workspace root before any I/O.
2. **No tool runs without an audit event**, including failures and denials.
3. **No write happens without an approval decision** recorded in the audit log.
4. **Secrets never cross a boundary**: not into tool results, not into audit
   `detail`, not into logs, not into model context.
5. **Providers are interchangeable** behind `ModelProvider`; agent-core never
   imports a concrete adapter.
6. **The CLI is a thin shell**: parsing + printing + the interactive approval
   prompt. All behaviour lives in tools/agent-core so the Milestone 4 desktop
   app reuses it unchanged.

## Storage

SQLite via Node's built-in `node:sqlite` (see plan §6 for schema and the
rationale/trade-off). Tables: `sessions`, `audit_events`, `settings`.
Only metadata is stored — never file contents, keys, or command output.
