# Changelog

User-visible changes to ForgeAgent.

## [1.0.0] — 2026-12-01 — Milestone 5: security, release readiness

First release. Everything from Milestones 1–4, hardened and packaged.

- **Windows installer:** ForgeAgent is now packaged as a per-user NSIS
  installer (`ForgeAgent Setup 1.0.0.exe`) produced by the GitHub
  Actions release workflow from the `v1.0.0` tag — see the project's
  Releases page. **The installer is unsigned**: Windows SmartScreen will
  show "More info → Run anyway" on first launch (`SETUP.md` explains).
- **Setup guide:** new `SETUP.md` — install, LM Studio/Ollama
  connection, first run, CLI summary, and a troubleshooting table.
- **Acceptance run:** new `ACCEPTANCE.md` — the PRD §13 matrix with
  evidence: 9 of 12 criteria PASS; the three real-model criteria
  (connect, explain, self-repair with a live model) are honestly
  **NOT RUN** — no local model endpoint exists in the development
  environment; they close with one session on the user's PC.
- **Security hardening:** a 19-case adversarial test suite (path
  attacks, secret-canary leakage, approval bypass, shell-injection,
  provider misuse) found and fixed two defects: null-byte paths are now
  rejected with a typed error by every tool, and non-http(s) provider
  URLs are rejected at configuration time instead of failing later with
  a misleading error. Checkpoint restore is now proven end-to-end, and
  the README restore procedure documents removing post-checkpoint files.
- **Dependency review:** full inventory checked against the GitHub
  Advisory Database (`npm audit` is blocked by the dev environment's
  registry proxy — recorded in `SECURITY.md`). `diff` 7.0.0 → 8.0.4 and
  `vitest` 3.2.7 → 4.1.12 clear 6 of 8 findings (incl. two criticals in
  a dev-only transitive package, now removed); the two remaining
  advisories are documented with decisions in `SECURITY.md` (one is a
  withdrawn advisory; one describes a zod v4 code path with a
  length-capped, local-only exposure here).
- **Scale sanity:** a generated ~1,500-file workspace test verifies
  listing caps, bounded search, and manifest detection at scale.
- Test suite: 97 tests, all passing. Packaging verified as far as the
  Linux dev VM allows (the final NSIS assembly needs Wine locally; the
  authoritative installer build is the windows-latest release workflow —
  status in `TESTING.md`).

## [0.4.0] — 2026-12-01 — Milestone 4: Electron + React desktop app

- New desktop app (Electron + React) over the exact core the CLI uses —
  same tools, sandbox, approval rules, and SQLite store; no behaviour is
  re-implemented in the UI layer.
  - Workspace sidebar: native open-folder dialog, lazy file tree driven by
    the sandboxed core listing (secrets/excluded folders never appear),
    git change indicators, read-only file preview, checkpoint button.
  - Conversation panel: task input (Enter to send), streamed agent
    activity, Stop button, final answer with the run's checks summary and
    real exit codes.
  - Approval cards in the UI for every core approval: file edits show the
    unified diff, commands show the exact command + cwd + risk level;
    Approve/Reject are explicit clicks, and closing the window denies
    everything pending (ApprovalBroker).
  - Activity tab (live run stream + stored audit trail), Diff tab
    (proposals, show_diff results, git working-tree diff), History tab
    (stored sessions and their audit events; clear-history with confirm).
  - Settings: provider base URL + model persisted in SQLite; Test
    connection shows the real adapter result with the LOCAL/REMOTE label;
    dark/light theme persisted. The safety rules are shown read-only —
    they are core behaviour, not preferences.
- API keys entered in the desktop Settings are kept **only in main-process
  memory for the session** — never written to SQLite, logs, or audit, and
  never echoed back to the UI.
- Core support changes: `Workspace.listDir` (single-level sandboxed
  listing for the tree), `ForgeStore` session/audit listing + history
  clearing, and bounded argument/result detail on agent tool events so the
  UI can render real command output and diffs.
- CI now also typechecks and bundles the desktop app on both OSes (with
  the Electron binary download skipped — bundling does not need it).
- Honest limits: the app is verified headlessly (real Electron binary
  boots, renderer loads — `FORGE_SMOKE_OK`); GUI visual verification has
  NOT been done (no inspectable display in the dev environment), Windows
  packaging remains Milestone 5, and the real local-model connection test
  and real-model repair run remain NOT RUN.

## [0.3.0] — 2026-12-01 — Milestone 3: command runner, checkpoints, repair loop

- `run_command` is implemented: approval-gated terminal execution with no
  shell (executable + argument array), sandbox-checked working directory,
  secret-named environment variables stripped from children, per-stream
  64 KB output caps, a 120 s default timeout, and process-tree kill on
  timeout/cancellation. The approval prompt shows the exact command, cwd,
  and risk classification; destructive commands (recursive deletion, disk
  tools, privilege escalation, shutdown, credential access, destructive
  git operations, network uploads) are flagged **elevated** — surfaced to
  the user, never auto-approved and never silently blocked.
- `create_checkpoint` is implemented: in git workspaces it creates a
  commit on `refs/forgeagent/checkpoints/<id>` using a temporary index —
  your branch, index, HEAD, and working tree are untouched; elsewhere it
  writes a bounded backup with a SHA-256 manifest under
  `.forgeagent/checkpoints/<id>/`. Secret files are never checkpointed.
  Restore instructions are in the README.
- Bounded repair loop: the agent counts consecutive failed `run_command`
  results and stops after the configured bound (3 retries) with a
  structured summary; every run reports a `checks` status
  (`passed`/`failed`/`not_run`) grounded in real exit codes.
- Project check-command detection (package.json test/build/typecheck
  scripts, pytest, cargo test) and two new CLI commands:
  `forgeagent check` (approval-gated, prints per-command exit codes and a
  final PASS/FAIL, exits 0/1 accordingly) and `forgeagent checkpoint`.
- Honest limits: the repair loop is verified with scripted providers
  only — an end-to-end repair driven by a real model remains **NOT RUN**
  (no local model endpoint on the development machine), as does the real
  local-model connection test.

## [0.2.0] — 2026-12-01 — Milestone 2: CLI vertical slice

- CLI (`forgeagent`): `list`, `read`, `search`, `manifest`, `git-status`,
  `edit`, `test-connection`, and `ask` commands.
- Workspace sandbox: canonical-path enforcement, traversal and symlink-escape
  rejection, generated-directory and secret-file exclusions.
- Working tools: `list_files`, `read_file`, `search_files`,
  `read_project_manifest`, `propose_file_edit`, `show_diff`,
  `apply_file_edit` (explicit approval required; stale proposals refused),
  `get_git_status`, `get_git_diff`, `request_user_approval`.
- Agent loop (bounded, cancellable) driving the real tools through a
  provider; verified with the mock provider and the stub-HTTP adapter tests.
- Session/audit trail in SQLite: every tool call, approval, and denial is
  recorded (metadata only — never file contents or keys).
- `run_command` and `create_checkpoint` are registered but return an explicit
  `NOT_IMPLEMENTED` result — they arrive in Milestone 3. Nothing is faked.

## [0.1.0] — 2026-12-01 — Milestone 1: Foundation

- Project scaffold: strict TypeScript, vitest, prettier.
- Documentation set: PRD (product contract), implementation plan,
  architecture, security, testing.
- Shared foundation: typed errors, config loading, structured logger, size
  limits.
- Provider interface (`ModelProvider`), an OpenAI-compatible adapter
  (configurable local endpoint, connection test, local/remote labelling, no
  silent cloud fallback), and a scripted mock provider for tests.
- Tool interfaces with strict zod input schemas and structured results.
- SQLite storage layer (built-in `node:sqlite`) with sessions/audit/settings
  schema and migrations.
