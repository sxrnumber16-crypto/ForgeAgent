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
  agent-core/  agent.ts (bounded tool loop with cancellation)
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
