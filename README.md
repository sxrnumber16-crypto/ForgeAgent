# ForgeAgent

A local-first AI coding agent: it opens a workspace you choose, reads and
searches the project, proposes file edits as diffs, and applies them
under a smart approval policy — normal in-workspace work flows directly,
while installs, publishing, and anything outside the workspace ask for
your explicit approval first. Local AI models (OpenAI-compatible endpoints
such as LM Studio or Ollama) are the default — your code is never silently
sent to a cloud provider.

**Status: v1.2.0** (v1.1.0 + provider model auto-scan with per-model
enable/disable, in-session model switching with a reasoning-effort
control, the smart approval policy with a Strict mode escape hatch, and
10 built-in development skills). All five milestones implemented and tested:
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
  that reference paths outside the workspace, and checkpoints.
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
  appear here, plus a Stop button while a run is active.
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
  Skills page for the bundled skills, the Safety page with the Strict
  mode toggle, the API key field,
  and the safety rules the core enforces, shown read-only because they
  are core behaviour, not UI preferences. The theme (dark/light) is
  switched in the window header and persisted.

**API key handling:** a key entered in Settings is sent to the main
process and kept **only in memory for that session** — it is never
written to SQLite, logs, or audit events, it is never echoed back to the
UI (the UI only shows whether a key is set), and it is gone when the app
exits. A key from the `FORGEAGENT_API_KEY` environment variable works the
same way it does for the CLI.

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
