# ForgeAgent — Setup Guide

Two ways to run ForgeAgent:

- **Windows installer** (recommended for everyday use) — the desktop app,
  no developer tools needed.
- **From source** — the CLI and/or the desktop app in development mode;
  needs Node.js.

For usage details beyond setup, see `README.md`. For what to do when
something goes wrong, see the [troubleshooting table](#troubleshooting)
at the bottom of this file.

## 1. Install from the GitHub Release (Windows)

1. Open the project's GitHub **Releases** page and download the installer
   asset, named like `ForgeAgent Setup 1.0.0.exe`.
2. Run it. The installer is per-user (not one-click): you can change the
   installation directory, and it creates a desktop shortcut.
3. **The installer is unsigned.** ForgeAgent has no code-signing
   certificate, so Windows SmartScreen will likely show
   "Windows protected your PC" the first time. Click **More info** →
   **Run anyway**. This is expected for an unsigned build; it does not
   mean the file is corrupted. (Verify the download came from the
   project's own GitHub Releases page.)
4. Launch **ForgeAgent** from the Start menu or the desktop shortcut.

Nothing else is required for the app itself — no Node.js, no git. git is
only used if you want the git tools/checkpoints inside a repository, and
a local model server (next section) is what powers the agent.

## 2. Connect a local model (required for agent tasks)

ForgeAgent is local-first: the agent loop talks to an OpenAI-compatible
endpoint that **you** run. The two supported local servers:

### LM Studio (default)

1. Install LM Studio and download a model inside it.
2. In LM Studio, open the **Local Server** tab, load the model, and start
   the server. Its default address is `http://127.0.0.1:1234/v1` —
   ForgeAgent's built-in default endpoint.
3. Note the exact model id LM Studio shows for the loaded model.

### Ollama

1. Install Ollama, then:
   ```powershell
   ollama pull <model>
   ollama serve
   ```
2. Ollama's OpenAI-compatible endpoint is `http://127.0.0.1:11434/v1`.

### Point ForgeAgent at the server

- **Desktop app:** open **Settings → Providers** and add a provider.
  Since v1.7 the usual providers are built in — pick one (OpenAI,
  Anthropic, Gemini, OpenRouter, Groq, LM Studio, Ollama, and more),
  and its base URL is already filled in; for a cloud provider you type
  only its **API key**. The key is saved in the app's local database
  and reused for that provider until you replace or remove it (see
  `SECURITY.md`); local servers need no key. Adding the provider scans
  **all** of its models automatically — enable the ones you want under
  **Settings → Models** or pick from the composer. **Test connection**
  runs a real test against the endpoint and reports success/failure,
  whether the endpoint is local or remote, and the models it lists.
  Tool-calling support is reported as _unknown_ — it cannot be probed
  reliably in advance.
- **CLI:** set the environment variables and run the same real test:
  ```powershell
  $env:FORGEAGENT_PROVIDER_URL = "http://127.0.0.1:1234/v1"
  $env:FORGEAGENT_MODEL = "<model id>"
  node dist/cli/main.js test-connection
  ```

A remote/cloud endpoint can be configured the same way, deliberately:
ForgeAgent labels it **REMOTE** everywhere and never falls back to one on
its own.

## 3. First run

1. **Pick a workspace:** in the desktop app click **Open folder…** and
   choose a project directory (CLI: pass the folder path to any command).
   The file tree shows only what the sandbox allows — secret files
   (`.env`, keys, credentials) and generated folders never appear.
2. **Check the connection** (Settings → Model → Test connection, or the
   CLI command above). Fix any error before starting a task — the agent
   reports provider failures honestly instead of pretending to work.
3. **Run a first task:** ask something read-only first, e.g.
   _"Explain this project's structure."_ Watch the activity panel: file
   reads are listed as they happen.
4. **Approve an edit:** ask for a small change. You will see the unified
   diff in an approval card before anything is written — **Approve**
   writes it, **Reject** leaves the file untouched. Terminal commands
   likewise always ask first, showing the exact command.
5. Optional but recommended before a bigger task: create a **checkpoint**
   (sidebar button, approval applies) so you can restore the pre-task
   state later (procedure in `README.md`).

## 4. From source (CLI + development)

Prerequisites: **Node.js 24** (22+ works; developed/tested on 24 — the
built-in `node:sqlite` means no native modules to compile) and git
(optional, for git features).

```bash
npm install
npm run build            # CLI → dist/
npm test                 # full vitest suite
npm run dev:desktop      # desktop app in dev mode (electron-vite)
npm run build:desktop    # desktop bundle → out/
npm run dist:win         # Windows NSIS installer → release/ (run on Windows; see TESTING.md for the Linux caveat)
```

CLI examples are in `README.md`. Sessions and the audit trail live in
SQLite at `~/.forgeagent/forgeagent.sqlite` (override with `--db <path>`
or the `FORGEAGENT_DB` environment variable). The database stores
metadata and settings — never file contents; the one secret it can
hold is a provider API key you chose to save on a profile (v1.7).
History can be cleared
from the desktop app's History view (Clear history) — that deletes all
stored sessions and audit events; settings are kept.

## Troubleshooting

| Symptom                                                    | Likely cause                                                                    | What to do                                                                                                                                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Test connection fails / "Could not reach the endpoint"     | Model server not running, wrong port, or wrong URL                              | Start LM Studio's local server or `ollama serve`; confirm the URL (`http://127.0.0.1:1234/v1` for LM Studio, `http://127.0.0.1:11434/v1` for Ollama); re-run Test connection          |
| "No model id configured"                                   | The model field is empty                                                        | Set the exact model id your server reports (desktop Settings → Model, or `FORGEAGENT_MODEL` for the CLI)                                                                              |
| Endpoint labelled REMOTE when you expected local           | URL host is not loopback/private-LAN (e.g. a cloud API URL or a public IP)      | If you meant a local server, fix the URL; if you meant remote, the label is correct and expected — content read by tools will be sent there                                           |
| Provider error mentions `http://` / scheme                 | A non-http(s) URL was entered (e.g. `file://…`)                                 | ForgeAgent only talks to http(s) endpoints; correct the URL (typed `INVALID_INPUT` error, by design)                                                                                  |
| Every action asks for approval                             | That is the MVP safety model, not a bug                                         | Commands and file edits always need an explicit Approve; in the CLI, `--yes` approves one invocation at a time                                                                        |
| An edit was refused as STALE_PROPOSAL                      | The file changed after the diff was proposed (you or another program edited it) | Ask the agent to re-propose so you review a fresh diff; your newer content is never overwritten silently                                                                              |
| A command was denied / did not run                         | Approval was rejected, or the run was cancelled/timed out (120 s default)       | Check the Activity panel / audit trail for the recorded reason; re-run and approve if it was intentional                                                                              |
| Checkpoint restore didn't remove a file you expected gone  | `git restore` only writes back checkpointed files; it never deletes             | Follow the full restore procedure in `README.md`: list the checkpoint tree (`git ls-tree -r --name-only <ref>`), compare with `git status`, delete post-checkpoint additions manually |
| Where is my history / how do I wipe it?                    | —                                                                               | SQLite DB at `~/.forgeagent/forgeagent.sqlite`; use the desktop History view's Clear history, or delete the file while ForgeAgent is closed                                           |
| SmartScreen blocks the installer                           | The build is unsigned (no code-signing certificate)                             | Click **More info → Run anyway**; only do this for installers downloaded from the project's own GitHub Releases                                                                       |
| Desktop app won't start from source on Linux               | Electron needs a display; headless environments need Xvfb                       | Use `xvfb-run -a npx electron --no-sandbox . --forge-smoke` to verify it boots (prints `FORGE_SMOKE_OK`); the supported target is Windows                                             |
| `npm install` fails resolving vitest peer deps on npm 10.9 | Known npm arborist bug (`edgesOut`) when changing vitest majors                 | `npm install --legacy-peer-deps` (this is how the current lockfile was produced; `npm ci` in CI installs from the lockfile directly)                                                  |
