# ForgeAgent

A local-first AI coding agent: it opens a workspace you choose, reads and
searches the project, proposes file edits as diffs, and applies them
under a smart approval policy — normal in-workspace work flows directly,
while installs, publishing, and anything outside the workspace ask for
your explicit approval first. Local AI models (OpenAI-compatible endpoints
such as LM Studio or Ollama) are the default — your code is never silently
sent to a cloud provider.

**Status: v1.7.0** (v1.2.0 + AGENTS.md instructions, context meter with
auto-compaction, Plan mode, diagnostics with post-edit repair, MCP
client, subagents, per-turn undo, session tabs and worktrees — and the
built-in provider catalog: 23 providers with baked-in base URLs, where
adding one takes only an API key and every model is auto-scanned). All five milestones implemented and tested:
Foundation, CLI vertical slice, command runner + checkpoints + repair
loop, the Electron + React desktop app, and Milestone 5 (adversarial
security hardening, dependency review, Windows packaging, PRD
acceptance run). The PRD §13 acceptance matrix is in `ACCEPTANCE.md` —
9 of 12 criteria PASS; the three criteria that need a real local model
endpoint are honestly marked NOT RUN (none exists in the development
environment). **New users: start with `SETUP.md`** (install from the
GitHub Release, connect LM Studio/Ollama, first run, troubleshooting).
Product requirements: `PRD.md`. Design: `IMPLEMENTATION_PLAN.md`,
`ARCHITECTURE.md`. Security: `SECURITY.md`. Verification status:
`TESTING.md`.

## Download (Windows)

Download `ForgeAgent Setup 1.0.0.exe` from the project's **GitHub
Releases** page and follow `SETUP.md`. The installer is **unsigned** —
Windows SmartScreen will ask you to click **More info → Run anyway** on
first launch. No Node.js or other tools are needed for the installed
app; you will still need a local model server (LM Studio or Ollama) for
agent tasks — `SETUP.md` walks through it.

## Requirements (from source)

- Node.js 22+ (developed and tested on Node 24; uses the built-in
  `node:sqlite`, so no native modules need compiling).
- git (only for the git tools; ForgeAgent works without it and reports
  "not a git repository" honestly).
- Optional: a local model server — LM Studio or Ollama — for the agent loop.

## Install and build

```bash
npm install
npm run build        # compiles TypeScript to dist/
npm test             # runs the vitest suite
npm run dist:win     # Windows NSIS installer → release/ (build on Windows; see TESTING.md)
```

## Development and CI — the GitHub route

ForgeAgent uses the same route as Salman's MobileHost project: code is
pushed to GitHub and **GitHub Actions** does the verification. The workflow
in `.github/workflows/ci.yml` runs on every push and pull request:

- `npm ci` on Node 24,
- typecheck (`tsc --noEmit`) for the core **and** the desktop code,
- the full vitest suite,
- the desktop bundle build (`electron-vite build`),

on **both `ubuntu-latest` and `windows-latest`**. The windows-latest job
matters: the development VM is Linux, so the Windows runner is how Windows
behaviour (path semantics, process spawning, test results) gets verified on
every push instead of only at the end. A second workflow,
`.github/workflows/release.yml`, builds the Windows NSIS installer on
`windows-latest` when a `v*` tag is pushed and publishes it to the GitHub
Release (manual runs upload it as a workflow artifact instead). Local
results are recorded in `TESTING.md`; nothing there claims a CI pass
before it has happened.

## CLI usage

All commands take a workspace folder. File operations are sandboxed to that
folder; secret files (`.env`, `*.key`, …) are always excluded.

```bash
# Inspect a project
node dist/cli/main.js list ./my-project
node dist/cli/main.js read ./my-project src/index.ts
node dist/cli/main.js search ./my-project "createServer"
node dist/cli/main.js manifest ./my-project
node dist/cli/main.js git-status ./my-project
node dist/cli/main.js git-diff ./my-project

# Propose → diff → approve → apply an edit
# (prints the unified diff, then asks y/N — nothing is written before approval)
node dist/cli/main.js edit ./my-project src/config.ts --replace "port: 3000" --with "port: 8080"

# Create a new file through the same approval flow
node dist/cli/main.js edit ./my-project notes.md --content-file ./draft.md

# Non-interactive use (scripts/tests): --yes is an explicit, per-invocation
# approval typed by you; --no denies. Without a TTY and without --yes/--no,
# the edit is denied by default.
node dist/cli/main.js edit ./my-project src/config.ts --replace "a" --with "b" --yes

# Run the project's checks (detects package.json test/build/typecheck
# scripts, pytest, or cargo test). Each command goes through the smart
# approval policy below (workspace-local checks run directly; anything
# that asks can be approved with --yes); prints every exit code and a
# final PASS/FAIL, and the CLI itself exits 0 only when everything passed.
node dist/cli/main.js check ./my-project
node dist/cli/main.js check ./my-project --yes

# Create a recovery checkpoint (asks for approval, or pass --yes).
# Git workspace → a commit on refs/forgeagent/checkpoints/<id> that does
# not touch your branch, index, or working tree.
# Non-git workspace → a copy under .forgeagent/checkpoints/<id>/.
node dist/cli/main.js checkpoint ./my-project --yes

# Check a model endpoint (reports honestly if nothing is listening)
node dist/cli/main.js test-connection

# Ask the agent (needs a reachable model endpoint; --mock uses the scripted
# mock provider and is labelled as such — it is not a real model)
node dist/cli/main.js ask ./my-project "Explain this project's structure"
```

Sessions and the audit trail are stored in SQLite at
`~/.forgeagent/forgeagent.sqlite` (override with `--db <path>` or
`FORGEAGENT_DB`). The database stores metadata only — never file contents or
API keys.

## Connecting a local model

ForgeAgent talks to any OpenAI-compatible HTTP endpoint.

**LM Studio:** start LM Studio, load a model, enable the local server
(default `http://127.0.0.1:1234/v1`), then:

```bash
export FORGEAGENT_PROVIDER_URL=http://127.0.0.1:1234/v1
export FORGEAGENT_MODEL=<model id shown by LM Studio>
node dist/cli/main.js test-connection
```

**Ollama:** `ollama serve` (default `http://127.0.0.1:11434/v1` is its
OpenAI-compatible route), `ollama pull <model>`, then set
`FORGEAGENT_PROVIDER_URL=http://127.0.0.1:11434/v1` and
`FORGEAGENT_MODEL=<model>`.

Notes:

- Neither LM Studio nor Ollama is assumed to be installed; `test-connection`
  tells you plainly when nothing answers.
- Tool-calling support varies by model. ForgeAgent cannot detect it reliably
  in advance and reports it as `unknown` rather than guessing; if a model
  cannot produce valid tool calls, the agent loop reports the malformed
  response instead of executing anything.
- A remote endpoint can be configured the same way, but ForgeAgent labels it
  **remote** in its output, and it is only ever used if _you_ configured it.
  There is no automatic fallback from local to remote.

## Providers in the desktop app (v1.7)

Settings → Providers starts from a built-in catalog — the base URL is
already filled in, so adding a provider takes **only its API key**.
The key is saved once (in the app's local database, on your machine)
and reused for that provider's scans and runs until you replace or
remove it; adding or rescanning a provider lists **all** the models
its endpoint reports, each with its own on/off switch. Anything not
listed can be added as a **Custom provider** (your own name, base URL,
and optional key).

| Provider | Base URL | Key |
| --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` | required |
| Anthropic (Claude) | `https://api.anthropic.com/v1` | required |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` | required |
| OpenRouter | `https://openrouter.ai/api/v1` | required |
| Groq | `https://api.groq.com/openai/v1` | required |
| DeepSeek | `https://api.deepseek.com/v1` | required |
| Mistral AI | `https://api.mistral.ai/v1` | required |
| xAI (Grok) | `https://api.x.ai/v1` | required |
| Together AI | `https://api.together.xyz/v1` | required |
| Fireworks AI | `https://api.fireworks.ai/inference/v1` | required |
| Perplexity | `https://api.perplexity.ai` | required |
| Cohere | `https://api.cohere.ai/compatibility/v1` | required |
| NVIDIA NIM | `https://integrate.api.nvidia.com/v1` | required |
| Cerebras | `https://api.cerebras.ai/v1` | required |
| SambaNova | `https://api.sambanova.ai/v1` | required |
| Moonshot (Kimi) | `https://api.moonshot.ai/v1` | required |
| Alibaba Qwen (DashScope) | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` | required |
| DeepInfra | `https://api.deepinfra.com/v1/openai` | required |
| Z.ai (GLM) | `https://api.z.ai/api/paas/v4` | required |
| Novita AI | `https://api.novita.ai/openai` | required |
| Hyperbolic | `https://api.hyperbolic.xyz/v1` | required |
| LM Studio (local) | `http://localhost:1234/v1` | none |
| Ollama (local) | `http://localhost:11434/v1` | none |

Notes: Anthropic and Gemini are reached through their official
OpenAI-compatibility layers. A few providers (Perplexity, SambaNova,
Qwen) may not expose a model-list endpoint — if a scan fails,
ForgeAgent reports that honestly instead of inventing a list.

## Commands, approval, and checkpoints

Approval rules — the **smart approval policy** (v1.2, owner-directed;
v1.0–v1.1 asked before every edit and command — see the addendum in
`ACCEPTANCE.md`):

- **Inside the open workspace, normal work needs no approval.** File
  edits apply directly (the diff is still computed first, shown in
  Review, and the decision is audited), and ordinary commands — build,
  test, lint, typecheck, format, `git status/diff/log/add/commit/branch`,
  local file operations, dev servers, and deletions whose targets are
  inside the workspace — run immediately.
- **Approval is still required** for: package installs/adds (including
  global installs), privilege escalation, download-and-execute patterns
  (`curl | sh`, `Invoke-Expression` on remote content), publishing and
  deploys (`git push`, package publish, deploy tools — anything that
  leaves the machine), network uploads, disk/format tools,
  shutdown/reboot, credential access and environment dumps, commands
  that reference paths outside the workspace, checkpoints, and — since
  v1.4 — **network access by the web tools** (`web_fetch` / `web_search`
  form their own *network* approval category: they ask before every
  use, like installs).
- **Any file access outside the workspace asks first**, with the exact
  absolute path and whether it is a read or a write; approving covers
  that single access only. **Secret files** (`.env`, `*.key`, `*.pem`,
  `id_rsa*`, `credentials*`) are refused outright everywhere — no
  approval can override that.
- **Strict mode** (Settings → Safety, off by default) restores the
  pre-v1.2 behaviour: every edit and every command asks.
- Every policy decision — auto-approved, user-approved, or rejected —
  is written to the audit trail.
- When approval IS required, the prompt shows the exact command and
  arguments, the working directory, and the risk classification:
  commands the classifier flags (recursive deletion, disk/format tools,
  privilege escalation, shutdown, credential access, destructive git
  operations, network uploads, installs) are labelled **elevated**.
- Commands run **without a shell**: the executable and its arguments are
  passed separately, so shell syntax (`|`, `>`, `;`, `$(…)`) in an
  argument does nothing. Commands that need a shell must name it
  explicitly (e.g. `cmd` / `powershell` as the command), which the
  approval prompt will show.
- Commands run inside the workspace with secret-named environment
  variables (`*KEY*`, `*TOKEN*`, `*SECRET*`, `*PASSWORD*`, `*CREDENTIAL*`)
  stripped, a 120 s default timeout, and capped output.

## Built-in skills

ForgeAgent ships 10 concise skills for app and web development in the
top-level `skills/` folder (architecture, React, REST APIs, responsive
CSS, Android/Kotlin/Compose, debugging, testing, git workflow, code
review, performance). The agent's system prompt lists the enabled
skills by name and description; when a task matches one, the agent
loads its full instructions with the `load_skill` tool. Manage them in
Settings → Skills — a disabled skill is hidden from the model entirely.

Restoring a git checkpoint (checkpoints never move your branch or index;
restoring is always a command _you_ run explicitly):

```bash
# See your checkpoints
git log --oneline refs/forgeagent/checkpoints/<id> -1
git ls-tree -r --name-only refs/forgeagent/checkpoints/<id>

# Restore the checkpointed files into your working tree
git restore --source refs/forgeagent/checkpoints/<id> -- .

# Or inspect one file without restoring
git show refs/forgeagent/checkpoints/<id>:src/config.ts
```

**Files created after the checkpoint are NOT removed by `git restore`** —
it only writes back what the checkpoint contains. To return fully to the
checkpointed state, compare the checkpoint's file list with your working
tree and delete the extras yourself, after reviewing them:

```bash
git ls-tree -r --name-only refs/forgeagent/checkpoints/<id>   # what the checkpoint holds
git status --porcelain                                        # untracked files not in that list are post-checkpoint additions — delete them manually if you want them gone
```

This exact procedure is exercised end-to-end by the recovery test in
`tests/adversarial.test.ts` (modify + delete + add, then restore).

Restoring a backup checkpoint: copy the files from
`.forgeagent/checkpoints/<id>/files/` back over the workspace;
`manifest.json` in that folder lists each file's SHA-256 so you can verify
the copies.

## Context, instructions, and asking (v1.3)

- **AGENTS.md instructions.** On workspace open and per run, ForgeAgent
  loads instruction files into the system prompt: the global
  `~/.forgeagent/AGENTS.md` (never created automatically), any
  `AGENTS.md` in parent directories up to the git root, and the
  workspace-root `AGENTS.md` — or, only when the root has no
  `AGENTS.md`, a root `CLAUDE.md`. Combined budget ~32 KB with an
  explicit truncation note. The loaded files are listed in the
  workspace header area and the Review tab — not invisible magic.
- **Context meter + compaction.** The composer shows estimated context
  usage (chars/4 heuristic, replaced by provider-reported usage when
  the endpoint returns it) against the active profile's **context
  window** (default 32768 tokens, editable per profile in Providers).
  When a run starts past 85% of the window, older turns are summarized
  by the active model into a single summary message (system + summary +
  last 6 messages kept verbatim), the session is marked compacted, and
  an audit event is recorded. A **Compact now** button does the same on
  demand. If summarization fails, the run proceeds uncompacted and the
  failure is shown — never hidden.
- **@mentions + attachments.** Typing `@` in the composer opens a file
  picker over the workspace files; choosing one adds a chip and inlines
  the file's content into the run context. The attach button and image
  paste add files too: text files behave like @mentions, images are
  sent to the provider as image parts (a model that rejects images
  surfaces that provider error — images are never silently dropped).
  **Secret files can never be attached** — the same absolute refusal as
  reading them applies, approval cannot override.
- **`update_plan` tool (#14).** For multi-step tasks the agent keeps a
  visible plan checklist (per-session), rendered as a card in the
  conversation and mirrored in Activity.
- **`ask_user` tool (#15).** The agent can pause and ask you a question
  (up to 4 options plus optional free text) on a card above the
  composer; your answer returns as the tool result. Cancelling the
  question cancels the run. The CLI asks on stdin; with `--yes`/`--no`
  or no terminal, the question is cancelled rather than guessed.

## Diagnostics, web tools, Plan mode, and resume (v1.4)

- **`project_diagnostics` tool (#16).** Auto-detects the workspace's
  check — a package.json `typecheck` script first (`npm run typecheck`),
  else a tsconfig plus the typescript dependency (`npx tsc --noEmit`),
  else the project's lint script / eslint config — and runs it through
  the same command machinery as `run_command` (smart approval policy,
  sandbox, caps). When nothing is detected it says so honestly. After
  **every applied edit** the agent runs it once automatically and feeds
  failures into the bounded repair loop; a Diagnostics line in the
  conversation and the Activity panel show "N errors / clean".
- **Web tools (#17, #18).** `web_fetch {url}` returns a page's readable
  text (HTML reduced to text, 512 KB cap, 15 s timeout); `web_search
  {query}` returns DuckDuckGo's top 8 results (title/URL/snippet) and a
  typed `NETWORK_ERROR` when DuckDuckGo blocks the request. Both are
  **network-category** tools: they ask for approval before every use.
- **Plan mode.** The composer's Plan | Build toggle is persisted per
  session. In Plan mode the tool layer enforces read-only: only
  list/read/search/manifest, `project_diagnostics`, the web tools,
  `load_skill`, `update_plan`, and `ask_user` are available — edit,
  command, and checkpoint calls are refused with a typed `PLAN_MODE`
  error. The agent finishes with a written plan, and **Build this
  plan** switches to Build mode and sends the plan as the task. CLI:
  `forgeagent ask --plan`.
- **Session resume.** Every run's conversation is stored with its
  session (bounded: 500 messages, 32 KB each). History items and Home
  recent sessions have **Resume**: the workspace reopens, the stored
  conversation is restored into the UI, and new messages continue in
  the same session. Sessions created before v1.4 have no stored
  messages — Resume reopens them with an explicit audit-only notice
  instead of a fake transcript. CLI: `forgeagent ask --resume
  <sessionId>`.

## Extensibility: MCP, subagents, slash commands, formatters (v1.5)

- **MCP client (stdio + streamable HTTP).** Settings → **MCP** manages
  servers — `{name, command, args[], env{}}` for a local stdio process,
  or a URL for a streamable-HTTP endpoint — persisted in the settings
  store. Servers start **lazily** on first use, are killed on app exit
  and workspace close, and their tools are offered to the model
  namespaced as `mcp__<server>__<tool>`. Calls are their own approval
  category (**mcp**): they ask first, unless the server is marked
  **Trusted** on the MCP page (Strict mode still asks). A crashed
  server surfaces a typed `MCP_ERROR`, is marked **failed** on the MCP
  page, and has a **Restart** action there. Server `env` values live
  only in your local settings database — they are never written to the
  audit trail or logs.
- **`task` tool (#19) — subagents.** The agent can delegate a focused
  sub-task to a child run of the same runner: its own session record
  (a child of the current session, linked in the audit trail both
  ways), the same workspace, provider, and approval policy — and **no
  task tool**: depth is capped at 1. The child's final summary returns
  as the tool result, and Activity shows the child's steps nested and
  collapsed under the task row. Plan mode refuses the tool like every
  other non-read-only tool.
- **Slash commands.** Markdown prompt templates in
  `<workspace>/.forgeagent/commands/*.md` and
  `~/.forgeagent/commands/*.md` (the file name is the command name;
  frontmatter carries the description; `$ARGUMENTS` in the body is
  replaced by what you type after the command; a workspace command
  shadows a global one). Typing `/` in the composer lists them
  alongside the built-ins (`/compact`, `/checkpoint`, `/plan`,
  `/build`); picking a custom command and sending expands it into the
  task text. Settings → **Commands** shows the read-only list. The CLI
  expands a leading `/name` in `ask` the same way.
- **Formatters.** After a successful `apply_file_edit`, when the
  workspace has Prettier (a config file, a `prettier` key, or the
  dependency), Prettier runs on **just the edited file** through the
  command machinery — the workspace-local binary when present, so
  nothing is downloaded. Failure is non-fatal and noted in Activity
  ("Formatted \<file\>" / "Formatter failed: …"). Toggle:
  Settings → General → **Format files after edits** (`formatters.auto`,
  default on).

## Pro surface: undo, session tabs, worktrees, export, notifications (v1.6)

- **Per-turn auto-checkpoints + Undo.** Before each Build-mode run the
  desktop app snapshots the workspace with the checkpoint machinery
  (labelled `auto/<sessionId>/<turn>`), keeping the newest **20** per
  workspace. These do **not** ask for approval — they are the app's own
  safety net, not an agent-initiated action (the agent-initiated
  `create_checkpoint` tool still asks; see `SECURITY.md`). The
  conversation header's **Undo last turn** button restores the files to
  the newest auto-checkpoint of the current session — behind a
  confirmation card, because restoring is destructive — consumes that
  checkpoint (a second Undo targets the turn before), and appends a
  note to the conversation. Restore writes back the checkpoint's file
  set exactly: files created during the turn are removed, deleted
  files come back, and secret files / excluded folders are never
  touched (they are never in a checkpoint). Plan-mode runs take no
  snapshot (Plan mode is read-only). A failed snapshot never blocks a
  run — it is audited and shown in Activity, and Undo simply stays
  unavailable for that turn.
- **Session tabs.** The workspace view has a tab strip of open sessions
  for the workspace: **New tab** starts a fresh session, each tab keeps
  its own conversation, and closing a tab drops it from the strip (the
  stored session stays in History). Runs remain **one at a time per
  workspace** — the core refuses a second concurrent run with a clear
  message, and tab switching/closing is disabled while a run is
  active. Queuing was rejected on purpose: approvals and `ask_user`
  questions are workspace-global, so a queued run starting later,
  unattended, could surface approval cards the user no longer expects;
  a clear refusal is the honest behaviour.
- **Worktrees.** Home project rows and the workspace header offer
  **Worktree**: `git worktree add` into a sibling folder
  `<name>-wt-<branch>` on a new branch `forge/<slug>`, recorded in
  recents and opened as its own project. Non-git workspaces get the
  action disabled with a tooltip in the workspace header (and an
  honest typed error from Home); git's own errors (taken folder,
  existing branch, …) are surfaced verbatim.
- **Session export.** From History and from a tab's **⋯** menu:
  **Export as Markdown** (conversation + tool-summary table) or
  **JSON** (structured session/messages/toolSummary), written to the
  file you pick in the native save dialog — nowhere else.
- **Notifications.** When a run completes, or an approval/question is
  requested, **while the app window is not focused**, a system
  notification is shown; clicking it focuses the window. Toggle:
  Settings → General → **Notifications** (`ui.notifications`, default
  on). Nothing is notified while you are looking at the app.
- **Open in VS Code.** A header button spawns `code <workspaceRoot>`
  (argument array, no shell). If `code` is not on PATH you get an
  honest error saying so. There is deliberately **no** VS Code
  extension in this release.

## Desktop app

The desktop app is an Electron + React window over the **same** core the
CLI uses — same tools, same sandbox, same approval rules, same SQLite
store. It adds no behaviour of its own; it is a safer, clearer way to
watch and approve what the agent does.

```bash
npm run dev:desktop     # electron-vite dev server + app window
npm run build:desktop   # production bundle into out/
```

Build outputs: `out/main/` (main process), `out/preload/` (the sandboxed
bridge), `out/renderer/` (the React UI). Packaged installer:
`npm run dist:win` (electron-builder → NSIS, output in `release/`), or
download the release build — see `SETUP.md`. From a bundle, the app also
runs unpackaged via `npx electron .` after a build.

What each part of the window does:

- **Workspace sidebar (left):** Open folder… (native dialog), a lazy file
  tree that only ever shows what the sandboxed core listing returns
  (secret files and excluded folders never appear), git change
  indicators, a Refresh button, and a Create checkpoint button
  (checkpoints always ask for approval). Clicking a file opens a
  read-only preview.
- **Conversation (centre):** describe a task and Send (Enter sends,
  Shift+Enter adds a line). Agent messages, the final answer, and the
  run's checks summary (passed/failed with the real last exit code)
  appear here, plus a Stop button while a run is active. The composer
  also carries the v1.3 context meter with **Compact now**, `@` file
  mentions with attachment chips, an attach button (text files inline;
  images go to the model as image parts), the loaded-instructions line,
  the agent's plan checklist card, and `ask_user` question cards
  anchored above the composer next to approval cards.
- **Approval cards:** whenever the smart approval policy needs a
  decision — an install or publish command, access outside the
  workspace, a checkpoint, or anything at all in Strict mode — a card
  appears directly above the composer with the exact details: the
  unified diff for edits, the exact
  command + working directory + risk level for commands, the absolute
  path + read/write for outside access. Approve/Reject are explicit
  clicks; there is no other way to approve, and closing the window
  denies everything pending.
- **Activity tab:** the live event stream of the current run (tool calls,
  command results with exit codes and output excerpts, approval
  decisions) and the stored audit trail from SQLite, refreshable.
- **Diff tab:** diffs from proposed edits and `show_diff` results, plus a
  "Show git diff" button for the working tree.
- **History tab:** the sessions stored in the local database (the store
  keeps session metadata and audit events, not transcripts — the detail
  view shows exactly what is stored) and a Clear history button behind an
  explicit confirm.
- **Settings (full screen):** provider profiles whose models are scanned
  automatically when a provider is added (per-model enable switches and
  Rescan under Providers; models grouped by provider under Models), a
  Skills page for the bundled skills, an **MCP** page for MCP servers
  (add/remove, Trusted toggle, live status + Restart) and a read-only
  **Commands** page for slash commands (both v1.5), the Safety page with the Strict
  mode toggle, the API key field,
  and the safety rules the core enforces, shown read-only because they
  are core behaviour, not UI preferences. The theme (dark/light) is
  switched in the window header and persisted.

**API key handling:** a key saved on a provider profile is stored in
the app's **local SQLite settings database** (your machine only, like
MCP server env values) and reused for that provider's scans and runs
until you replace or remove it — enter it once and it keeps working.
The separate session key for the direct endpoint is kept **only in
memory** and is gone when the app exits. Either way, a key is never
written to logs or audit events, never included in session exports,
and never echoed back to the UI — the UI only shows whether a key is
saved. A key from the `FORGEAGENT_API_KEY` environment variable works
the same way it does for the CLI.

## What's not here yet (honest list)

- The repair loop is verified with scripted (mock) providers only; an
  end-to-end repair driven by a **real** model has **not** been run
  (PRD acceptance criteria 2, 3, 7 — see `ACCEPTANCE.md`).
- The real local-model connection test has **not** been run on the
  development machine (no endpoint exists there); see `TESTING.md`.
- The desktop UI has not had a human visual QA pass (no inspectable
  display in the development environment); it is verified by build,
  headless boot smoke, and renderer tests.
- PRD Phase 5 optional extensions (other providers, browser automation,
  IDE integrations) are out of scope for the MVP and not implemented.
- v1.6's VS Code support is the **Open in VS Code** button only — no
  VS Code extension exists. System notifications are unit-tested with
  a mocked Notification; whether an OS build displays them has not
  been verified on a real desktop (same headless limit as above).

## Troubleshooting

The full troubleshooting table lives in `SETUP.md`. The short version:

- **`test-connection` fails with a connection error** — the model server is
  not running or the URL/port is wrong. Start LM Studio's server or
  `ollama serve`, and check `FORGEAGENT_PROVIDER_URL`.
- **`APPROVAL_DENIED` for an outside path** — the file you named resolves
  outside the workspace (directly or through a symlink), the
  outside-access approval was refused (or no UI was attached to approve
  it). Approve the access when asked, or copy the file into the
  workspace.
- **`SECRET_FILE` errors** — the file matches the secret-exclusion patterns
  (`.env`, keys, credentials). ForgeAgent will not read it, by design, and
  no approval can override this.
- **`STALE_PROPOSAL` on apply** — the file changed after the diff was
  proposed. Re-propose the edit so a fresh diff is computed.
- **ExperimentalWarning: SQLite** — expected on Node 24; `node:sqlite` is
  built in but still flagged experimental. It does not affect behaviour.
