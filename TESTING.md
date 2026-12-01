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
