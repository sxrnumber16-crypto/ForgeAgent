# ForgeAgent — Testing

How to run the checks, and the **actual** verification status of the current
build. This file is updated with real results after every milestone; a check
is only ever listed as passed if it was run and passed.

## Commands

```bash
npm run format:check   # prettier --check
npm run typecheck      # tsc --noEmit (strict)
npm test               # vitest run — full suite
npm run build          # tsc → dist/
```

## What the suite covers

- Path traversal (`../`, absolute outside paths) and symlink-escape rejection.
- Secret-file exclusion from list / read / search.
- Invalid tool inputs → structured errors (no uncaught throws).
- Provider behaviour against a local stub HTTP server (success, HTTP error,
  malformed JSON, unreachable host) and the mock provider.
- Approval-denied edit leaves the file byte-identical; approved edit applies;
  `show_diff` output matches the real change; stale proposals are refused.
- Git status/diff on a real temporary repository and on a non-repository.
- Audit events are recorded for tool calls, approvals, and denials.
- Agent loop with the mock provider: tool call → real tool result → final
  answer; malformed tool calls handled; iteration cap respected.
- `run_command` (Milestone 3): approved command runs and captures stdout;
  denied command provably does not run (marker-file test); timeout kills
  the process and returns `timedOut`; output beyond the 64 KB cap is
  truncated and flagged; cwd outside the workspace is rejected; secret-named
  environment variables are stripped from the child. Risk classifier unit
  tests cover deletion, destructive git, privilege/disk/shutdown,
  credential access, network uploads (elevated) vs installs/downloads
  (standard).
- `create_checkpoint` (Milestone 3): git checkpoint creates the ref with
  HEAD, branch, index, and working-tree status provably unchanged, and the
  secret file is absent from the checkpoint tree; denied ⇒ no ref. Backup
  checkpoint copies files, excludes `.env`, and its manifest SHA-256
  values match the sources.
- Check-command detection: package.json scripts (test/build/typecheck),
  pytest (pyproject.toml/pytest.ini), cargo (Cargo.toml), none.
- Bounded repair loop: scripted fail → propose/apply edit → re-run →
  pass yields `checks.status: "passed"` with real attempt counts; endless
  failure stops at the repair bound (`stopReason: "repair_limit"`);
  no commands ⇒ `checks.status: "not_run"`.

## Verification status — Milestone 3 (2026-12-01)

All commands below were actually run on the development machine
(Node v24.22.1, Linux) on 2026-12-01:

- Formatting (`prettier --check`): **PASS** — all files clean.
- Type check (`tsc --noEmit`, strict): **PASS** — no errors.
- Unit/integration tests (`vitest run`): **PASS — 60/60 tests, 10/10
  files** (paths 6, workspace 7, tools 11, provider 7, agent 4, cli 4,
  run-command 10, checkpoint 3, project-commands 5, repair-loop 3).
- Build (`tsc -p tsconfig.build.json` → `dist/`): **PASS**.
- CLI smoke (built binary, real processes):
  - `--help` lists the new `check` and `checkpoint` commands: **PASS**.
  - `forgeagent check --yes` in a temp npm project whose test script
    exits 0: printed `npm run test: exit 0` and `PASS`, CLI exit code 0:
    **PASS**.
  - `forgeagent check --yes` in a temp npm project whose test script
    exits 1: printed `npm run test: exit 1` and `FAIL`, CLI exit code 1:
    **PASS**.
  - `forgeagent checkpoint --yes` in a temp non-git project created a
    backup checkpoint with manifest: **PASS**.
- GitHub Actions CI for the Milestone 3 commit: **NOT RUN** — the commit
  is local; CI (ubuntu-latest + windows-latest) runs when the parent
  pushes it. Windows process-tree kill (`taskkill`) is therefore
  implemented but **not yet verified** on a Windows runner.
- **End-to-end repair with a real model: NOT RUN** — the repair loop is
  verified with scripted providers (mock + a test provider driving the
  real tool pipeline). No local model endpoint exists on this machine.
- **Real local-model connection test (LM Studio / Ollama): NOT RUN** —
  unchanged from Milestones 1–2; no endpoint exists on the development
  machine.

## Verification status — Milestones 1 + 2 (2026-12-01)

All commands below were actually run on the development machine
(Node v24.22.1, Linux) on 2026-12-01:

- Formatting (`prettier --check`): **PASS** — all files clean.
- Type check (`tsc --noEmit`, strict): **PASS** — no errors.
- Unit/integration tests (`vitest run`): **PASS — 39/39 tests, 6/6 files**
  (paths 6, workspace 7, tools 11, provider 7, agent 4, cli 4).
- Build (`tsc -p tsconfig.build.json` → `dist/`): **PASS** —
  `dist/cli/main.js` produced with shebang; bin path verified.
- CLI smoke test on a temporary workspace (built binary, real process):
  **PASS** — `list` omitted the `.env` file; `search` for the secret value
  returned 0 matches; `edit --replace … --yes` printed the unified diff,
  applied it, and the file contained the new value; `ask --mock` ran the
  real `list_files` tool and labelled its answer as mock; `test-connection`
  against a dead endpoint exited 1 with an honest `ok: false` report.
- GitHub Actions CI (`.github/workflows/ci.yml`): **NOT RUN** — the repo
  has not been pushed yet; CI runs first on the initial push (ubuntu-latest
  + windows-latest, Node 24, `npm ci`, typecheck, tests).
- **Real local-model connection test (LM Studio / Ollama): NOT RUN** — no
  local model endpoint exists on the development machine. The
  OpenAI-compatible adapter is verified against a stub HTTP server instead.
  This stays NOT RUN until a real endpoint is available; it must not be
  reported as passed before then.
- Windows packaging / Windows path-semantics verification: NOT RUN
  (development machine is Linux) — Milestone 5.
