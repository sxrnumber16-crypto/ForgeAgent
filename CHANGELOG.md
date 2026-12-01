# Changelog

User-visible changes to ForgeAgent. Versions are pre-1.0 while the MVP is in
development.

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
