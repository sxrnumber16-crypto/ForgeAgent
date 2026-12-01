# Changelog

User-visible changes to ForgeAgent. Versions are pre-1.0 while the MVP is in
development.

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
