# Changelog

User-visible changes to ForgeAgent.

## [1.7.0] — 2026-12-03 — Built-in provider catalog

- **Pick a provider, type the key once, done.** Settings → Providers
  now opens with a built-in catalog of 23 providers — OpenAI,
  Anthropic (Claude), Google Gemini, OpenRouter, Groq, DeepSeek,
  Mistral, xAI (Grok), Together, Fireworks, Perplexity, Cohere,
  NVIDIA NIM, Cerebras, SambaNova, Moonshot (Kimi), Alibaba Qwen,
  DeepInfra, Z.ai (GLM), Novita, Hyperbolic, plus local LM Studio and
  Ollama — each with its OpenAI-compatible base URL baked in (still
  editable, for proxies and regional endpoints). Cloud providers ask
  only for the API key; local ones ask for nothing. A **Custom
  provider** option keeps the free-form flow (your own name + base
  URL + optional key).
- **Profile API keys are saved and reused.** A key entered on a
  profile is stored in the app's local settings database (its own
  entry, like MCP server env values) and authenticates that profile's
  model scans, rescans, and chat runs until you replace it, remove it,
  or the provider expires it — no re-typing, ever. The UI shows only
  "API key saved" (never the key), profiles carry Replace/Remove key
  actions, and deleting a profile deletes its key. Keys never appear
  in audit events, logs, session exports, or the system prompt. The
  old session-only key remains as the memory-only fallback for the
  direct endpoint.
- **Scans return ALL models.** The per-profile model cap rose from
  200 to 1000, so large catalogs (OpenRouter lists several hundred)
  are no longer truncated; per-model enable switches and
  merge-on-rescan semantics are unchanged.
- Honest edges, unchanged: providers that expose no model-list
  endpoint (Perplexity, SambaNova, Qwen may not) fail their scan with
  a typed error instead of a fake list; Anthropic and Gemini are
  reached through their official OpenAI-compatibility layers.

## [1.6.2] — 2026-12-03 — Windows test fix

- **Test-only fix:** the v1.6 worktree test's fixture repo now pins
  `core.autocrlf=false` / `core.eol=lf` (the same pin the adversarial
  suite already used). On Windows runners git's default
  `core.autocrlf=true` rewrote LF as CRLF on worktree checkout, so one
  byte-exact content assertion failed on platform conversion — 285 of
  286 tests passed, including every v1.6.1 fix. No product code changed
  since 1.6.1.

## [1.6.1] — 2026-12-03 — Windows fixes

- **Windows: diagnostics, formatter, and MCP servers work again.**
  The Windows CI job failed 8 tests that passed on Linux, all from
  one family of causes: ForgeAgent spawns everything with
  `shell: false`, but on Windows `npm`, `npx` and every
  `node_modules/.bin` tool are `.cmd` batch shims, which Node refuses
  to spawn without a shell since the CVE-2024-27980 fix
  (`spawn EINVAL`). A shared Windows spawn resolution
  (`resolveSpawnTarget` in `src/tools/run-command.ts`) now locates
  the executable (PATH/PATHEXT for bare names, the working directory
  for path commands — never the working directory for bare names) and
  runs a Node.js shim as `node <the shim's own JS entry>` — exactly
  what the shim itself would have executed, still with no shell. A
  genuine batch program that wraps no Node entry is refused with a
  typed error instead of being rerouted through cmd.exe. This fixes
  `project_diagnostics` and the post-edit repair loop (which run
  `npm`/`npx`), the post-edit Prettier formatter (which also probes
  the extensionless `.bin/prettier` shim on Windows now), and MCP
  stdio servers configured with shim commands such as `npx …` (the
  MCP client uses the same resolution). "Open in VS Code" goes
  through the same resolution, so the button no longer reports
  `code` as missing on Windows when VS Code is installed.
- **Test fixes (no assertions weakened):** the temp-workspace helper
  canonicalises its root with `realpath`, matching how the product
  canonicalises every workspace root — on Windows runners `tmpdir()`
  returns the 8.3 short form (`C:\Users\RUNNER~1\...`) while the
  product returns the long form, which failed one session-resume
  comparison; and the process-spawning tests in `phase3.test.ts` got
  the same 30 s timeout the phase 2 spawn tests already used, for
  Windows process-start latency.

## [1.6.0] — 2026-12-02 — Pro surface

- **Per-turn auto-checkpoints + Undo**: before each Build-mode run,
  the desktop app snapshots the workspace with the checkpoint
  machinery, labelled `auto/<sessionId>/<turn>`, keeping the newest
  20 per workspace. These do NOT ask for approval — they are the
  app's own safety net, not an agent-initiated action (the
  `create_checkpoint` tool still asks; the distinction is documented
  in SECURITY.md). **Undo last turn** in the conversation header
  restores the files to the newest auto-checkpoint behind a
  confirmation card, consumes it, and appends a conversation note.
  Restores write the checkpoint's file set exactly (post-turn files
  removed, deleted files restored) and never touch secret files.
  Plan-mode runs take no snapshot; a failed snapshot never blocks a
  run (audited + shown in Activity).
- **Session tabs**: a tab strip of open sessions per workspace — new
  session / switch / close tab — each tab with its own conversation
  (backed by the core's stored messages). Runs stay one-at-a-time
  per workspace: a second concurrent run is refused with a clear
  message (deliberately not queued — approvals and questions are
  workspace-global), and tab switching/closing is disabled mid-run.
- **Worktrees**: Home project rows and the workspace header offer
  **Worktree** — `git worktree add` into a sibling folder
  `<name>-wt-<branch>` on a new branch `forge/<slug>`, opened as its
  own project and recorded in recents. Non-git workspaces disable
  the action with a tooltip (workspace header) and git's own errors
  surface verbatim.
- **Session export**: from History and the session tab menu —
  **Export as Markdown** (conversation + tool summary) or **JSON**,
  written to the file picked in the native save dialog.
- **Notifications**: a system notification when a run completes or
  an approval/question is requested while the app window is not
  focused; clicking it focuses the window. Toggle in
  Settings → General (**Notifications**, default on).
- **Open in VS Code**: a header button spawns `code <workspaceRoot>`;
  when `code` is not on PATH the error says so honestly. No VS Code
  extension ships in this release (explicitly out of scope).

## [1.5.0] — 2026-12-02 — Extensibility

- **MCP client (stdio + streamable HTTP)**: Settings → new **MCP**
  page — add/remove servers `{name, command, args[], env{}}` (stdio)
  or a URL (streamable HTTP), persisted in settings. Servers spawn
  lazily on first use as children of the app and are killed on app
  exit / workspace close. Their tools are exposed to the model as
  `mcp__<server>__<tool>` and calls go through the approval policy as
  the new **mcp** category: ask by default, auto for a server marked
  **Trusted** (Strict mode still asks). A crashed server surfaces a
  typed `MCP_ERROR`, is marked failed on the MCP page, and has a
  **Restart** action. Env values are stored only in the local settings
  database and are never written to audit events or logs.
- **New tool `task` (#19) — subagents**: the agent can delegate a
  focused sub-task to a child run of the same runner with its own
  session record (child of the current session; the audit trail links
  parent ↔ child), the same workspace + approval policy, and a bounded
  budget. The child does **not** get the task tool (depth 1). Its final
  summary returns as the tool result; Activity shows the child's steps
  nested and collapsed. Plan mode refuses the tool.
- **Slash commands**: Markdown prompt templates in
  `<workspace>/.forgeagent/commands/*.md` and
  `~/.forgeagent/commands/*.md` (frontmatter `description`; body with
  `$ARGUMENTS` substitution; workspace shadows global). The composer's
  `/` popup lists the built-ins (`/compact`, `/checkpoint`, `/plan`,
  `/build`) plus custom commands; invoking one expands it into the
  task text. Settings → **Commands** shows the read-only list. The CLI
  `ask` expands a leading `/name` the same way.
- **Formatters**: after a successful `apply_file_edit`, a workspace
  with Prettier (config file or dependency) gets the edited file
  formatted through the command machinery (workspace-local binary
  preferred). Failure is non-fatal and noted in Activity ("Formatted
  \<file\>" / "Formatter failed: …"). New setting `formatters.auto`
  (default on) in Settings → General.

## [1.4.0] — 2026-12-02 — Coding power

- **New tool `project_diagnostics` (#16) + automatic post-edit checks**:
  the workspace's check is auto-detected (package.json `typecheck`
  script → `npm run typecheck`; else tsconfig + typescript dependency →
  `npx tsc --noEmit`; else the lint script / eslint config; else an
  honest "no check detected") and run through the real command
  machinery under the smart approval policy. After every applied edit
  the agent runs it once automatically and feeds failures into the
  bounded repair loop; the Activity panel and a Diagnostics line show
  "N errors / clean".
- **New web tools `web_fetch` (#17) and `web_search` (#18)**: GET a
  page as readable text (512 KB cap, 15 s timeout, scripts/styles
  stripped) and search via DuckDuckGo's HTML endpoint (top 8, typed
  NETWORK_ERROR when blocked). Both are a new **network** approval
  category: they ask first, like installs and publishing.
- **Plan mode**: a Plan | Build toggle in the composer, persisted per
  session. Plan mode is enforced read-only in the tool layer — only
  inspection, diagnostics, web, load_skill, update_plan and ask_user
  are available; edit/command/checkpoint calls are refused with a
  typed `PLAN_MODE` error. A finished plan offers **Build this plan**,
  which switches to Build mode and sends the plan as the task. CLI
  parity: `ask --plan`.
- **Session resume**: session conversations are now stored
  (session_messages, bounded) after every run. History items and Home
  recent sessions have **Resume** — the workspace reopens, the stored
  conversation is restored, and work continues in the same session.
  Sessions created before v1.4 have no stored messages and resume with
  an honest audit-only notice. CLI parity: `ask --resume <sessionId>`.

## [1.3.0] — 2026-12-02 — Context & loop fundamentals

- **AGENTS.md instructions**: workspace open and every run load the
  global `~/.forgeagent/AGENTS.md`, parent-directory `AGENTS.md` files
  up to the git root, and the workspace-root `AGENTS.md` (or a root
  `CLAUDE.md` fallback) into the system prompt, under a ~32 KB budget
  with a truncation note. Loaded files are shown in the UI
  (instructions line + Review tab).
- **Context meter + compaction**: per-profile context window (default
  32768, editable in Providers); composer meter shows estimated tokens
  (provider-reported usage preferred when available); auto-compaction
  past 85% at run start summarizes older turns (last 6 kept verbatim,
  audit-recorded) plus a manual **Compact now**; failures surface
  honestly and the run proceeds uncompacted.
- **Composer @mentions + attachments**: `@` opens a workspace file
  picker; chosen files are chipped and inlined into the run. Attach
  button + image paste: text files inline like mentions, images are
  sent as image parts (provider rejections surface as-is). Secret
  files can never be attached — absolute refusal, as with reads.
- **New tool `update_plan` (#14)**: per-session plan checklist,
  rendered as a card in the conversation and mirrored in Activity.
- **New tool `ask_user` (#15)**: pauses the run with a question card
  above the composer (options + optional free text; CLI asks on
  stdin). The answer returns as the tool result; cancelling cancels
  the run.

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
