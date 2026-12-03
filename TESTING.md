# ForgeAgent — Testing

How to run the checks, and the **actual** verification status of the current
build. This file is updated with real results after every milestone; a check
is only ever listed as passed if it was run and passed.

## Phase 3 — 2026-12-02 (v1.5.0)

Gates (all local, this VM), run in order on the v1.5.0 tree:

| Check                       | Result                                        |
| --------------------------- | --------------------------------------------- |
| `npm run format`            | PASS (tree prettier-formatted)                |
| `npm run typecheck`         | PASS                                          |
| `npm run typecheck:desktop` | PASS                                          |
| `npx vitest run`            | **PASS — 23 test files, 261/261 tests** (244 pre-existing + 17 new in `tests/phase3.test.ts`) |
| `npm run build`             | PASS                                          |
| `npm run build:desktop`     | PASS (`out/main`, `out/preload`, `out/renderer`) |
| `npm run build:preview`     | PASS (`out/preview`)                          |

New coverage (`tests/phase3.test.ts`, 17 tests): MCP client against a
fixture stdio MCP server written for the tests (`tests/fixtures/
mcp-echo-server.mjs`) — connect/list/call, trust gating (untrusted
denial, trusted auto, strict policy unit), `isError` → typed
`MCP_ERROR`, crash → failed status + Restart; streamable-HTTP
transport against a local stub endpoint; an end-to-end agent run
calling an MCP tool. task tool: child session created with
`parent_session_id`, audit linkage both ways, child never offered the
task tool + nested call refused `LIMIT_EXCEEDED`, Plan-mode refusal,
missing-provider typed failure. Slash commands: discovery
(workspace-over-global), frontmatter, `$ARGUMENTS` expansion.
Formatter: detection (dependency + config), format-after-edit with a
fixture Prettier binary, failure non-fatal, `formatters.auto` off.
Desktop: MCP settings validation/persistence/manager wiring +
Restart and `listCommands` through `DesktopCore`.

Not run: a real third-party MCP server and a real model (no endpoint
on this VM) — the MCP coverage is the fixture/stub above, stated
plainly. CI (GitHub Actions, Ubuntu + Windows) runs on push; this
phase is committed locally only, per its instructions.

## Milestone 5 — 2026-12-01 (v1.0.0)

Gates (all local, this VM):

| Check                               | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run format:check`              | PASS                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `npm run typecheck`                 | PASS                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `npm run typecheck:desktop`         | PASS                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `npx vitest run`                    | **PASS — 15 test files, 97/97 tests** (75 pre-existing + 22 new)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `npm run build`                     | PASS                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `npm run build:desktop`             | PASS (`out/main`, `out/preload`, `out/renderer`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `npm run dist:win` (local, Linux)   | **PARTIAL — final NSIS step FAILED, exact error below**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| CI release workflow (`release.yml`) | **PASS (verified 2026-12-02)** — Release run #3 on the `v1.0.0` tag succeeded on windows-latest; the GitHub Release `v1.0.0` carries `ForgeAgent Setup 1.0.0.exe` (117 MB). CI runs #9/#10 on the same commit also green (97/97 on Ubuntu + Windows). Two earlier release attempts failed and were fixed: a Windows CRLF conversion in the checkpoint-restore test (fixed by pinning `core.autocrlf=false` in the test repo) and electron-builder's implicit tag publishing (fixed with `--publish never`; publishing is the workflow's softprops step) |

New coverage:

- `tests/adversarial.test.ts` (19 tests): path attacks (`../` chains,
  absolute POSIX/Windows/UNC paths, backslash traversal, null bytes,
  trailing dot/space names, mid-path symlink, symlink loop);
  secret-named files in subfolders unreachable by list/read/search; a
  canary secret planted in `.env` asserted absent from all tool
  results, the checkpoint backup (walked on disk), and every SQLite
  audit row; approval bypass under the deny-all default (edits,
  commands, checkpoints — zero side effects) and stale-proposal
  tampering; shell-metacharacter command arguments arriving as single
  literal argv entries; adversarial env names stripped from the child
  environment; remote endpoints labelled with the REMOTE warning;
  non-http(s) provider URLs rejected; truncation/search/edit bounds;
  and the README checkpoint-restore procedure executed end-to-end
  (modify + delete + add → restore → original state).
  Two defects were found by this suite and fixed — null-byte paths
  (now a typed `INVALID_INPUT` for all tools) and non-http(s) provider
  URLs (now rejected in the provider constructor). Details in
  `SECURITY.md`.
- `tests/perf-sanity.test.ts` (3 tests): a generated workspace of
  ~1,500 files across 200 directories — listing counts and caps,
  search finds a unique token with bounded results after scanning all
  files, manifest detection works.
- Dependency review: `npm audit` is **blocked** in this environment
  (registry proxy: `403 … policy_denied` on the audit endpoint — the
  command was run; that refusal is its real output). The review was
  instead executed against the GitHub Advisory Database API over the
  full lockfile inventory: 230 unique packages / 8 confirmed findings
  before remediation → 224 packages / 2 findings after (`diff` → 8.0.4,
  `vitest` → 4.1.12; tinypool removed). Remaining two findings and
  decisions are recorded in `SECURITY.md`.

`npm run dist:win` local outcome (exact): electron-vite built the app;
electron-builder assembled `release/win-unpacked/` and the NSIS payload
(the produced `app.asar` was inspected and contains `out/main/index.js`
plus the runtime dependencies `diff` and `zod`), then the final NSIS
installer assembly failed: **`wine process failed ENOENT … spawn wine
ENOENT`** — electron-builder needs Wine to finish an NSIS build on
Linux, and Wine is not installed on this VM. The 190 KB
`ForgeAgent Setup 1.0.0.exe` stub it left behind is **not** a valid
installer and was deleted with the rest of `release/`. The authoritative
installer build is the windows-latest release workflow (**verified
2026-12-02**: Release `v1.0.0` published with `ForgeAgent Setup 1.0.0.exe`,
117 MB).

Still **NOT RUN** after Milestone 5 (unchanged, by environment):

- Real local-model connection test and any real-model agent run —
  no LM Studio/Ollama endpoint exists on this VM. PRD acceptance
  criteria 2, 3, 7 stay NOT RUN in `ACCEPTANCE.md` for this reason.
- Human visual QA of the desktop UI (no inspectable display).
- Installing and running the packaged `.exe` on a real Windows machine
  (the installer is published in Release `v1.0.0`; the install test itself
  happens on Salman's PC).

## Commands

```bash
npm run format:check      # prettier --check
npm run typecheck         # tsc --noEmit (strict) — core
npm run typecheck:desktop # tsc --noEmit — desktop main/preload + renderer
npm test                  # vitest run — full suite
npm run build             # tsc → dist/
npm run build:desktop     # electron-vite → out/ (main, preload, renderer)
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
- Desktop (Milestone 4): `ApprovalBroker` — approve resolves true, reject
  resolves false, `denyAll` (window close / cancel) resolves false, an
  unknown or already-answered approval id is ignored, a missing renderer
  or a throwing push channel denies instead of hanging. `DesktopCore`
  handlers (Electron-free, tested directly) — settings round-trip through
  a real `ForgeStore` file and across instances; `settings:set` refuses
  API-key-like keys and unknown keys; the session API key is provably
  memory-only (a fresh instance over the same store does not have it);
  `files:list` hides secret files and excluded directories; `files:read`
  of a secret is a typed refusal; a second `agent:run` while one is in
  progress (against a gated stub provider) is rejected, and cancelling
  the first still delivers its completion. Renderer smoke tests (jsdom +
  Testing Library, fake `window.forge` bridge defined in the test) —
  main regions and empty states render with no workspace open; the
  Settings screen shows the provider fields, the password-type key field
  and the session-only note; History and Diff tabs show their empty
  states.

## Verification status — Milestone 4 (2026-12-01)

All commands below were actually run on the development machine
(Node v24.22.1, Linux) on 2026-12-01:

- Formatting (`prettier --check`): **PASS** — all files clean.
- Type check, core (`tsc --noEmit`, strict): **PASS**.
- Type check, desktop (`tsc --noEmit` for main/preload/handlers and for
  the renderer with no Node types): **PASS**.
- Unit/integration tests (`vitest run`): **PASS — 75/75 tests, 13/13
  files** (the Milestone 1–3 suites unchanged: paths 6, workspace 7,
  tools 11, provider 7, agent 4, cli 4, run-command 10, checkpoint 3,
  project-commands 5, repair-loop 3 — plus desktop-approval-broker 6,
  desktop-handlers 6, desktop-renderer 3).
- Build, core (`tsc -p tsconfig.build.json` → `dist/`): **PASS**.
- Build, desktop (`electron-vite build`): **PASS** — emits
  `out/main/index.js`, `out/preload/index.cjs`, and
  `out/renderer/index.html` + hashed JS/CSS assets.
- Electron binary smoke (headless, Xvfb):
  `xvfb-run -a npx electron --no-sandbox --version` → `v45.5.0`: **PASS**.
- Electron app smoke: `xvfb-run -a npx electron --no-sandbox . --forge-smoke`
  starts the real app (main process, IPC handlers, sandboxed preload,
  renderer load) and prints `FORGE_SMOKE_OK`, exit code 0: **PASS**.
- **GUI visual verification: NOT DONE** — this environment has no display
  a human can inspect; the smoke test proves the app boots and the
  renderer loads, not that it looks right. Layout/visual QA happens on a
  real machine.
- GitHub Actions CI for the Milestone 4 commit: **NOT RUN** — the commit
  is local; CI (ubuntu-latest + windows-latest, now including
  `typecheck:desktop` and `build:desktop` with the Electron binary
  download skipped) runs when the parent pushes it.
- **Real local-model connection test (LM Studio / Ollama): NOT RUN** —
  unchanged; no endpoint exists on the development machine.
- **End-to-end repair with a real model: NOT RUN** — unchanged; verified
  with scripted providers only.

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
  - windows-latest, Node 24, `npm ci`, typecheck, tests).
- **Real local-model connection test (LM Studio / Ollama): NOT RUN** — no
  local model endpoint exists on the development machine. The
  OpenAI-compatible adapter is verified against a stub HTTP server instead.
  This stays NOT RUN until a real endpoint is available; it must not be
  reported as passed before then.
- Windows packaging / Windows path-semantics verification: NOT RUN
  (development machine is Linux) — Milestone 5.
