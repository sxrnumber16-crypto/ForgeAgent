# Changelog

User-visible changes to ForgeAgent.

## [1.2.1] — 2026-12-02 — Approval card placement

- **Approval cards now appear directly above the composer** (the task
  input), anchored at the bottom of the conversation column like a
  permission prompt, instead of at the top of the conversation. The
  message list scrolls independently above the card; when no approval
  is pending, nothing renders there and the layout is unchanged. Card
  content, risk pills, and Approve/Reject behaviour are identical;
  long diffs/details inside the anchored card scroll internally so
  the buttons always stay visible.

## [1.2.0] — 2026-12-02 — Model auto-scan, smart approvals, built-in skills

- **Provider model auto-scan.** Adding a provider profile now asks only
  for a name and an endpoint — on save, the app scans `GET /models` and
  stores the model list on the profile (`models: [{id, enabled}]`,
  `scannedAt`). If the server is down, the profile still saves with an
  empty list and a null scan time, and shows the error plus a **Rescan**
  button (never a fake list). Rescan merges: surviving models keep
  their enabled flags, new models default to enabled, vanished models
  are dropped. Each profile's models have per-model **enable/disable
  switches** (Providers page and the new grouped Models page); disabled
  models never appear in any picker. v1.1 profiles migrate on read
  (their single model becomes a one-item enabled list). A run on a
  profile with no scanned models — or all models disabled — refuses
  with an honest "rescan or check the server" error instead of silently
  using a typed name.
- **In-session model switching + effort.** The composer model chip is
  now a picker: enabled models grouped by provider, applying from the
  next message. Next to it, an **effort chip** (Auto / Low / Medium /
  High, persisted as `ui.effort`): non-Auto runs send
  `reasoning_effort` to the provider; Auto omits the field entirely.
  (Only some models/servers honour it; others ignore it.)
- **Smart approval policy (owner-directed).** Inside the open
  workspace, file edits apply directly and ordinary commands
  (build/test/lint/git-local/file ops/dev servers, in-workspace
  deletes) run without a prompt — diffs still land in Review and every
  decision is audited. Approval is still required for installs,
  publishing/deploys, privilege escalation, download-and-execute,
  uploads, disk/shutdown/credential operations, commands touching
  outside paths, checkpoints, and **any file access outside the
  workspace** (new `outside_access` approval showing the exact resolved
  path and read/write). Secret files are still refused outright
  everywhere — approval cannot override. **Strict mode**
  (Settings → Safety) restores the pre-v1.2 ask-everything behaviour.
  SECURITY.md, the README, and an ACCEPTANCE.md addendum document the
  change; the v1.0 acceptance record is unchanged.
- **Built-in skills.** 10 original, concise skills for app and web
  development ship in `skills/` (web-app-architecture,
  react-and-frontend-craft, rest-api-design, responsive-css-layout,
  android-kotlin-compose, debugging-methodically, testing-and-qa,
  git-workflow-and-commits, code-review-checklist,
  performance-optimization), packaged via electron-builder
  extraResources. New tool **`load_skill`** (#13) returns a skill's
  instructions (24 KB cap); the agent's system prompt lists enabled
  skills, and a new **Settings → Skills** page offers per-skill
  enable/disable switches and body previews. Disabled skills are
  hidden from the model entirely. The CLI shares the same core, so
  skills, Strict mode, and the effort setting apply there too (the CLI
  `edit` command keeps its own always-ask confirmation).

## [1.1.0] — 2026-12-02 — OpenCode-standard UI: Home, full-screen Settings, Review

The desktop app is reorganised around a Home screen and a full-screen
Settings, in a minimal neutral (zinc) design language. The agent core —
approvals, sandbox, checkpoints, audit — is unchanged in behaviour.

- **Home screen (new start view):** centered search, a Projects list
  (recently opened workspaces, persisted by the core, most-recent
  first, max 12) with per-project avatar colours, and a Recent sessions
  list. Clicking a project or a session reopens its workspace without
  the folder dialog (new `workspace:recents` / `workspace:openPath`
  IPC; a missing or non-folder path is a typed error).
- **Design language v2:** near-black zinc palette (`#141414` /
  `#1A1A1A` panels, `#2A2A2A` hairlines) and a matching light theme;
  primary buttons are near-white on black / black on white. Ember
  survives only in the logo mark and the changed-file dot; file-type
  icon tints are desaturated. Theme gains a **System** option that
  follows the OS appearance.
- **Full-screen Settings** (replaces the Settings tab): General (app
  version, SQLite data-file location, platform, API-key status, clear
  history — via a new `app:info` IPC), Appearance (Dark / Light /
  System), Providers (saved provider profiles — name + endpoint +
  model, set-active applies to the live config, delete; profiles are
  persisted in settings and can never contain an API key), Models
  (the active endpoint's live model list via a new `provider:listModels`
  IPC, click to activate, manual-entry fallback), Shortcuts (the real,
  now-implemented set: Enter / Shift+Enter, Esc stops a run,
  Ctrl/⌘+O, Ctrl/⌘+,, Ctrl/⌘+1–4), Safety (the enforced-by-core facts,
  unchanged).
- **Review panel:** the Diff tab becomes Review — a changed-files list
  from git status (M/A/D status letters) on top; clicking a file loads
  its diff below (the git-diff IPC now accepts an optional path).
- **Composer model chip:** shows the active model; clicking it opens
  Settings → Models.

## [1.0.1] — 2026-12-02 — Desktop UI redesign

Presentation only — no behaviour, IPC, or core changes.

- **New design system:** layered dark theme (ember accent `#F97316` →
  `#F59E0B`), fully restyled light theme, Inter-first type stack, 8/12px
  radii, hairline borders, elevated cards with soft shadows, thin custom
  scrollbars, and accent focus rings throughout.
- **Icons everywhere:** a hand-written inline SVG icon set (no new
  dependencies) — header logo mark, file-type icons tinted by extension,
  tab icons, activity kind icons, status dots, and icon buttons.
- **Header:** logo mark + wordmark, workspace path pill, and a model
  status pill (status dot + model name + LOCAL/REMOTE chip); the theme
  toggle is now a segmented control.
- **Approval card:** shield header with a risk pill (STANDARD /
  ELEVATED RISK / FILE EDIT) derived from the core's own classification,
  monospace command block on an inset, gradient Approve and outlined
  Reject buttons; elevated-risk cards get a red accent border.
- **Diff view:** file header bar, old/new line numbers, and a sign
  column alongside the add/remove tinting.
- **Sidebar:** full-width gradient "Open folder" button, file filter
  input (filters already-loaded files), indent guide lines, amber
  changed-file dots.
- **Composer & panels:** the task composer is an elevated card; activity
  items are cards with kind icons and status dots; settings gained a
  result card and a shield-icon safety list; empty states have icons and
  guidance.
- **App icon:** new hexagon-F ember mark (`build/icon.png`, 512×512),
  wired into the Windows installer build.
- **Preview harness (dev-only):** `preview/` + `npm run build:preview`
  renders the real UI in a plain browser against a mock bridge for
  visual QA; it is not part of the packaged app.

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
