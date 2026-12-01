# ForgeAgent

A local-first AI coding agent: it opens a workspace you choose, reads and
searches the project, proposes file edits as diffs, and applies them only
after your explicit approval. Local AI models (OpenAI-compatible endpoints
such as LM Studio or Ollama) are the default — your code is never silently
sent to a cloud provider.

**Status:** Milestones 1 (Foundation), 2 (CLI vertical slice), and 3
(command runner, checkpoints, repair loop) implemented and tested. The
desktop app is **not** built yet — see "What's not here yet" below.
Product requirements: `PRD.md`. Design: `IMPLEMENTATION_PLAN.md`,
`ARCHITECTURE.md`. Security: `SECURITY.md`. Verification status:
`TESTING.md`.

## Requirements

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
```

## Development and CI — the GitHub route

ForgeAgent uses the same route as Salman's MobileHost project: code is
pushed to GitHub and **GitHub Actions** does the verification. The workflow
in `.github/workflows/ci.yml` runs on every push and pull request:

- `npm ci` on Node 24,
- typecheck (`tsc --noEmit`),
- the full vitest suite,

on **both `ubuntu-latest` and `windows-latest`**. The windows-latest job
matters: the development VM is Linux, so the Windows runner is how Windows
behaviour (path semantics, process spawning, test results) gets verified on
every push instead of only at the end. In Milestone 5, the Electron desktop
packaging for Windows will likewise run on the `windows-latest` Actions
runner and the installer will ship via **GitHub Releases**.

Until the repository's first push, CI has not run yet — local results are
recorded in `TESTING.md`, and nothing here claims a CI pass before it
happens.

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
# scripts, pytest, or cargo test). Each command asks for approval first
# (or pass --yes); prints every exit code and a final PASS/FAIL, and the
# CLI itself exits 0 only when everything passed.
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
  **remote** in its output, and it is only ever used if *you* configured it.
  There is no automatic fallback from local to remote.

## Commands, approval, and checkpoints

Approval rules (PRD FR-06/FR-07):

- **Every terminal command requires explicit approval** — there is no
  allowlist or auto-approve in the MVP. The prompt shows the exact command
  and arguments, the working directory, and a risk flag: destructive
  commands (recursive deletion, disk/format tools, privilege escalation,
  shutdown, credential access, destructive git operations, network
  uploads) are labelled **elevated**. Elevated commands are not blocked —
  you decide — but they are never approved silently either.
- Commands run **without a shell**: the executable and its arguments are
  passed separately, so shell syntax (`|`, `>`, `;`, `$(…)`) in an
  argument does nothing. Commands that need a shell must name it
  explicitly (e.g. `cmd` / `powershell` as the command), which the
  approval prompt will show.
- Commands run inside the workspace with secret-named environment
  variables (`*KEY*`, `*TOKEN*`, `*SECRET*`, `*PASSWORD*`, `*CREDENTIAL*`)
  stripped, a 120 s default timeout, and capped output.

Restoring a git checkpoint (checkpoints never move your branch or index;
restoring is always a command *you* run explicitly):

```bash
# See your checkpoints
git log --oneline refs/forgeagent/checkpoints/<id> -1
git ls-tree -r --name-only refs/forgeagent/checkpoints/<id>

# Restore the checkpointed files into your working tree
git restore --source refs/forgeagent/checkpoints/<id> -- .

# Or inspect one file without restoring
git show refs/forgeagent/checkpoints/<id>:src/config.ts
```

Restoring a backup checkpoint: copy the files from
`.forgeagent/checkpoints/<id>/files/` back over the workspace;
`manifest.json` in that folder lists each file's SHA-256 so you can verify
the copies.

## What's not here yet (honest list)

- The Electron + React desktop app — Milestone 4.
- Windows packaging and a full PRD acceptance run — Milestone 5.
- The repair loop is verified with scripted (mock) providers only; an
  end-to-end repair driven by a **real** model has **not** been run.
- The real local-model connection test has **not** been run on the
  development machine (no endpoint exists there); see `TESTING.md`.

## Troubleshooting

- **`test-connection` fails with a connection error** — the model server is
  not running or the URL/port is wrong. Start LM Studio's server or
  `ollama serve`, and check `FORGEAGENT_PROVIDER_URL`.
- **`PATH_ESCAPE` / `SYMLINK_ESCAPE` errors** — the file you named resolves
  outside the workspace (directly or through a symlink). This is the sandbox
  working as intended; ForgeAgent has no outside-workspace override yet.
- **`SECRET_FILE` errors** — the file matches the secret-exclusion patterns
  (`.env`, keys, credentials). ForgeAgent will not read it, by design.
- **`STALE_PROPOSAL` on apply** — the file changed after the diff was
  proposed. Re-run the edit so a fresh diff is shown and approved.
- **ExperimentalWarning: SQLite** — expected on Node 24; `node:sqlite` is
  built in but still flagged experimental. It does not affect behaviour.
