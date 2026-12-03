# ForgeAgent — Security

Threat model, permission rules, and honest limitations for the
Milestone 1–5 build (v1.0.0), updated for the v1.2 smart approval
policy (owner-directed, 2026-12-02 — see the addendum in
`ACCEPTANCE.md`) and for v1.4 (network approval category, Plan mode,
stored session conversations — see the v1.4 addendum in
`ACCEPTANCE.md`). Product-level requirements: PRD §11.
Implementation plan: `IMPLEMENTATION_PLAN.md` §5.

## Threat model

ForgeAgent runs code-adjacent operations on a user's machine at the request of
an AI model. The model, the repository contents, webpages, and command output
are **all untrusted input**. The design assumption is that the model may be
manipulated (prompt injection in a README, a source comment, an issue text) or
simply wrong — so safety is enforced in code, never by asking the model to
behave.

## Enforced controls (implemented and tested in M1–M3)

- **Workspace sandbox (logical, code-enforced).** Workspace root is
  canonicalised with `realpath` at open. Every tool path is resolved and its
  canonical target must remain inside the root for unapproved access.
  Since v1.2, a path that resolves outside the root (`../` traversal, an
  absolute outside path, a symlink in the middle of a path) is not simply
  rejected: it raises an **outside-access approval** naming the resolved
  REAL target path, the access kind (read/write), and the requesting
  tool. Approval covers that single call; denial returns
  `APPROVAL_DENIED` and nothing is read or written. Covered by
  adversarial tests, including the mid-path symlink case, where the
  approval must show the real target — never the in-workspace alias.
- **Secret exclusion — absolute.** `.env*`, `*.key`, `*.pem`, `*.p12`,
  `id_rsa*`, `id_ed25519*`, `credentials*`, `*.secret` are excluded from
  listing, reading, and search — so they cannot reach model context through
  any tool. This refusal applies **everywhere**, inside or outside the
  workspace, and **no approval can override it** (v1.2 outside-access
  approvals check the secret patterns — on both the name as given and
  the resolved real target — before any prompt is shown). There is no
  override flag.
- **Generated-directory exclusion.** `.git`, `node_modules`, `build`,
  `.gradle`, `dist`, `.next`, `out`, `vendor`, `.forgeagent` are not walked.
- **Approval policy for writes (v1.2 smart policy).** Inside the open
  workspace, `apply_file_edit` applies directly: the unified diff is
  still computed first (and shown in Review), the decision is audited as
  `decision: "auto"`, and stale-edit protection still applies. Writes
  outside the workspace ask via the outside-access approval at propose
  time. **Strict mode** (setting `safety.strictApprovals`, off by
  default) restores the pre-v1.2 rule that every edit asks; under
  Strict mode a denial leaves the target file byte-identical (tested).
  The CLI `edit` command always asks (its own y/N confirmation),
  whatever the policy setting.
- **Stale-edit protection.** A proposal captures the SHA-256 of the file it
  was made against; if the file changed since, `apply_file_edit` refuses
  (`STALE_PROPOSAL`) instead of overwriting user work.
- **Bounded everything.** File reads are size-capped (default 256 KB),
  search results are capped, git output is capped, tool inputs are
  schema-limited. Oversized content is truncated with an explicit marker or
  rejected — never silently swallowed.
- **Safe process spawning.** Git is invoked with `execFile` and argument
  arrays (no shell string interpolation), inside the workspace, with a
  timeout and output cap.
- **No silent cloud.** The provider adapter talks only to the configured
  base URL. Local vs remote is classified and displayed. No fallback path to
  any remote endpoint exists in the code.
- **Secrets hygiene.** API keys come from the environment or — since
  v1.7 — from a profile's saved key in the settings store; either way
  they are never logged, never written to audit events, and are
  redacted if they appear in an error message from a server. The
  repository contains no credentials; `.gitignore` excludes `.env`
  and `*.sqlite`.
- **Auditability.** Every tool call, approval, and denial writes an
  `audit_events` row (tool, ok/failed, bounded secret-free summary).

## Command execution (implemented in Milestone 3, PRD FR-06; policy updated in v1.2)

- **Smart approval policy for commands.** Whether `run_command` asks is
  decided by `src/agent/approval-policy.ts` from the risk classification
  plus the paths the command references. Workspace-local, non-installing
  commands (build/test/lint/format, read-only and local-write git, local
  file operations, dev servers) run without a prompt, and the automatic
  decision is audited. Commands in the always-ask categories below, and
  any command referencing a path outside the workspace, require an
  explicit approval decision; the request shows the exact command and
  arguments, the resolved working directory, and the risk
  classification. Denial is a typed `APPROVAL_DENIED` and spawns nothing
  (tested in Strict mode and for install commands: a denied command's
  side-effect file never appears). Strict mode makes every command ask.
- **No shell.** Commands spawn with `shell: false`; the command is an
  executable plus an argument array. Shell metacharacters, pipes, and
  redirection in arguments are inert data, never interpreted.
- **Risk classification.** `classifyCommand` flags as **elevated**:
  recursive/forced deletion (`rm -rf/-r/-f`, `del /s /q`, `rmdir /s`,
  `Remove-Item -Recurse/-Force`), disk/format tools (`format`, `mkfs*`,
  `dd`, `diskpart`, `fdisk`, `parted`), privilege escalation (`sudo`,
  `runas`, `su`, `doas`, `pkexec`), shutdown/reboot, credential access
  (naming `.env`, `id_rsa*`, credential stores, or bare `env`/`printenv`/
  `set` environment dumps), destructive git operations (`push`,
  `reset --hard`, `clean -f`, `checkout -- .`, `branch -D`), and network
  uploads (`curl`/`wget` with `-d`/`--data*`/`-T`/`--upload-file`/`-F`/
  `--form`). Since v1.2 the classifier also assigns machine-readable
  **categories**: `install` (npm/pnpm/yarn/bun install|add, pip install,
  gem/bundle install, cargo add|install, go get|install, OS package
  managers, global installs), `publish` (git push, package publish,
  docker push, deploy tools), `download_exec` (`curl | sh`,
  Invoke-Expression on remote content, a shell handed a URL), plus
  `privilege`, `credential`, `disk`, `shutdown`, and `upload`. The
  categories **install, publish, privilege, download_exec, credential,
  disk, shutdown, upload always require approval**; `deletion` and
  `destructive` require approval only when the command reaches outside
  the workspace (in-workspace deletes are explicitly allowed by the
  owner). Plain downloads (no upload payload, nothing executed) are
  standard and run under the smart policy.
- **Working directory.** The working directory is resolved through the
  same canonical-path sandbox as file tools; an outside cwd makes the
  command ask (the resolved absolute directory is shown), and denial
  runs nothing. (Commands themselves, once approved — or auto-approved
  as workspace-local — run with the user's own OS privileges: the
  sandbox constrains ForgeAgent's file tools and the command's starting
  directory, not what a command's code chooses to do. A workspace-local
  build script can still do anything the user could; the policy gates
  the categories above, not arbitrary code the user already keeps in
  their workspace. Review accordingly.)
- **Environment stripping.** Children receive `process.env` minus every
  variable matching `/KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i`, so
  `FORGEAGENT_API_KEY` and similar values never reach a command or its
  output (tested).
- **Bounds and kill.** Per-stream output caps (64 KB), a default 120 s
  timeout, and cancellation all terminate the **whole process tree**
  (`taskkill /T /F` on Windows, process-group `SIGKILL` on POSIX).
- **Network category (v1.4).** The web tools (`web_fetch`, `web_search`)
  form a distinct **network** approval category in
  `src/agent/approval-policy.ts` (`networkApprovalPolicy`): every call
  asks for explicit approval under the smart policy — like installs and
  publishing — because it sends data off the machine; Strict mode asks
  as it does for everything gated. A denial is a typed `APPROVAL_DENIED`
  and no request is issued (tested: the target server sees zero hits).
  Fetches are GET-only http/https, capped at 512 KB and 15 s, and HTML
  is reduced to readable text (scripts/styles stripped) before the
  model sees it. Search uses DuckDuckGo's HTML endpoint; a block or
  unparseable response is a typed `NETWORK_ERROR`, never an empty
  success. `project_diagnostics` runs the project's own detected check
  through this same command machinery, so it inherits every control in
  this section.
- **Plan mode (v1.4).** In Plan mode the agent loop refuses every tool
  outside the read-only allowlist (`PLAN_MODE_TOOLS` in
  `src/policy/policy.ts`) with a typed `PLAN_MODE` error before the
  tool executes, and only the read-only definitions are offered to the
  provider at all. The refusal is audited. Plan mode weakens nothing:
  the web tools inside it still pass the network approval gate, and
  secret files remain refused absolutely in every mode.
- **Stored conversations (v1.4).** Session transcripts live in the local
  SQLite store (`session_messages`), bounded to 500 messages of 32 KB
  per session, so sessions can be resumed. They contain what the model
  saw and said — including tool results, which are already capped by
  the agent loop and never contain secret-file contents (secret files
  are refused before any read). API keys are never part of a transcript.
  Clearing history deletes stored messages along with sessions and
  audit events.
- **Checkpoints exclude secrets.** `create_checkpoint` snapshots only the
  files the workspace lister can see, so secret files and excluded
  directories are never copied into a git checkpoint tree or a backup
  (tested via `git ls-tree`). Git checkpoints use a temporary index file:
  the user's index, HEAD, branch, and working tree are untouched, and
  ForgeAgent **never** auto-commits to a branch, auto-pushes, resets, or
  discards user work (Master Prompt §7).
- **Auto-checkpoints vs the checkpoint gate (v1.6).** The desktop host
  creates a checkpoint automatically before each Build-mode run
  (label `auto/<sessionId>/<turn>`, newest 20 kept per workspace)
  WITHOUT an approval prompt. This is not a policy bypass, and the
  distinction matters: the `create_checkpoint` tool asks because
  creation there is **agent-initiated** — the model chose to write
  state. An auto-checkpoint is the **app's own** safety net taken on
  the user's behalf before the user's own prompt runs, in the same
  category as an editor's local history; it can only ever write a
  snapshot of files the workspace lister can already see (secrets and
  excluded directories are never included, exactly as above). The
  destructive direction stays gated: **Undo** (restoring a checkpoint)
  requires the user's explicit click on a confirmation card in the UI,
  refuses while a run is active, and is audited. A restore touches
  only lister-visible files — a secret file created after the
  checkpoint is never deleted by an Undo (tested). Auto-checkpoints do
  not weaken Strict mode: Strict still asks for every agent action;
  the snapshot is not an agent action.
- **Worktrees, export, VS Code, notifications (v1.6).** Worktree
  creation runs `git worktree add` with an argument array (never a
  shell) into a sibling folder the user asked for; failures surface
  git's stderr. Session export renders only the local store's data
  for the chosen session and is written solely to the path the user
  picks in the native save dialog. "Open in VS Code" spawns
  `code <workspaceRoot>` with an argument array and no shell; a
  missing `code` is an honest error, not a silent no-op. Notification
  text is bounded (run summaries are truncated) and contains the same
  secret-free summaries the audit trail holds.

## Desktop app (implemented in Milestone 4)

The renderer is the least-trusted part of the system — it renders text the
model produced — so it holds no privileges at all:

- **Renderer isolation.** The window runs with `contextIsolation: true`,
  `nodeIntegration: false`, and `sandbox: true`. The renderer has no Node
  access, no filesystem access, and no IPC access beyond the single typed
  `window.forge` bridge exposed by the preload script. Its TypeScript
  config has no Node types, so Node imports do not even compile.
- **Content Security Policy.** Packaged loads get
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
img-src 'self' data:; connect-src 'self'; object-src 'none';
base-uri 'none'` via response headers (and a matching meta tag in the
  HTML). No remote content can load; navigation and new windows are denied
  outright.
- **Approval routing.** Core approval requests reach the user only through
  the `ApprovalBroker`: a pending request is pushed to the renderer and
  resolves solely from an explicit Approve/Reject click. Window close,
  run cancellation, a missing renderer, or a broken push channel all
  resolve **deny** — there is no timeout-approve and no default-allow path.
- **API keys in the desktop app.** Two kinds, kept apart. The session
  key is held only in main-process memory: never written to SQLite,
  never logged, never audited, never sent back to the renderer, and
  gone when the app exits. A **profile key** (v1.7) is persisted on
  purpose — in the local SQLite settings database, in its own entry,
  exactly like MCP server env values — so the provider it belongs to
  keeps working until the user replaces or removes it. Both kinds
  travel only through dedicated IPC channels: the settings handler
  refuses any key-like settings key outright, profile records refuse
  an `apiKey` field, and the renderer only ever learns "a key is
  saved / not saved" per profile — never a key value. Keys are never
  written to audit events, logs, session exports, or the system
  prompt, and the provider adapter redacts its key from its own error
  messages. See the v1.7 section below.
- **Same core, same rules.** The desktop main process wires the identical
  config → store → workspace → agent stack as the CLI; sandbox, secret
  exclusion, and approval gating are the core's, not re-implemented in
  the UI layer. All IPC inputs are validated in the main process and all
  errors cross the bridge as typed envelopes.

## Milestone 5 adversarial hardening (2026-12-01)

A dedicated adversarial suite (`tests/adversarial.test.ts`, 19 tests)
attacks the controls above: `../` chains, absolute Windows/UNC paths,
backslash traversal, null-byte names, trailing dot/space names, symlinks
in the middle of a path, symlink loops, secret-named files in subfolders,
a canary secret planted in `.env` (asserted absent from every tool
result, checkpoint, and audit row), approval bypass under the deny-all
default, stale-proposal tampering, shell-metacharacter injection through
command arguments, adversarial environment-variable names, and provider
misconfiguration. Two real defects were found and fixed:

1. **Null-byte paths** were accepted by `propose_file_edit` and only
   failed later, at apply time, as an untyped `INTERNAL` error from
   Node's fs layer (nothing was ever written — the outcome was safe but
   the behaviour was wrong). `resolveInsideWorkspace` now rejects any
   path containing a null byte with a typed `INVALID_INPUT` error, for
   every tool at once.
2. **Non-http(s) provider URLs** (`file://`, `ftp://`) were accepted by
   the provider adapter and failed later with a misleading
   `PROVIDER_UNREACHABLE`. The adapter now validates the scheme in its
   constructor and throws a typed `INVALID_INPUT`; only `http://` and
   `https://` endpoints can ever be constructed.

The suite also proved the documented checkpoint-restore procedure
end-to-end (modify + delete + add, then restore) and exposed a
documentation gap: `git restore` never removes files created _after_ a
checkpoint. The README restore procedure now documents that step
explicitly. A large-project sanity suite (`tests/perf-sanity.test.ts`,
~1,500 files) covers list/search/manifest behaviour and caps at scale.

## Dependency review (2026-12-01)

**Method.** `npm audit` was attempted first and is **blocked in the
development environment** — the registry proxy refuses the audit
endpoint (`403 Forbidden - POST
https://registry.npmjs.org/-/npm/v1/security/audits/quick -
policy_denied`). That is an environment restriction, not a project
result, so the review was performed against the **GitHub Advisory
Database** (the reviewed data npm audit itself is built from) via its
global advisories API: every unique package@version in
`package-lock.json` was queried, and each returned advisory's
vulnerable-version range was re-checked against the locked version
before being counted.

**Before remediation:** 230 unique packages checked; **8 confirmed
findings** across 7 advisories:

| Package        | Locked  | Advisory                              | Severity | Where            |
| -------------- | ------- | ------------------------------------- | -------- | ---------------- |
| tinypool       | 1.1.1   | GHSA-5gmw-xhrv-c9v3 (CVE-2026-104848) | critical | dev (via vitest) |
| tinypool       | 1.1.1   | GHSA-85c8-ppgw-ccpr (CVE-2026-104849) | critical | dev (via vitest) |
| @vitest/mocker | 3.2.7   | GHSA-82fw-gwwq-j7x9 (CVE-2026-84373)  | medium   | dev              |
| vitest         | 3.2.7   | GHSA-82fw-gwwq-j7x9 (CVE-2026-84373)  | medium   | dev              |
| @vitest/mocker | 3.2.7   | GHSA-qxg6-89mg-rqv8 (CVE-2026-112949) | medium   | dev              |
| picomatch      | 4.0.7   | GHSA-fc5q-39xc-vjpf (CVE-2026-112366) | high     | dev              |
| diff           | 7.0.0   | GHSA-73rr-hh4g-fpgx (CVE-2026-24001)  | low      | **runtime**      |
| zod            | 3.25.76 | GHSA-mrhx-c7xc-m3w5 (CVE-2023-54404)  | high     | **runtime**      |

**Remediation** (the manual equivalent of `npm audit fix`, applied
because the audit endpoint is unreachable here; every gate re-run green
afterwards — 97/97 tests):

- `diff` 7.0.0 → **8.0.4** — clears the jsdiff `parsePatch`/`applyPatch`
  DoS finding. (ForgeAgent only ever calls `createPatch`, so the
  vulnerable functions were unreachable in our code regardless.)
- `vitest` 3.2.7 → **4.1.12** (dev) — removes `tinypool` from the tree
  entirely and brings `@vitest/mocker` to 4.1.12, clearing 5 findings.
  (npm 10.9.4's arborist crashes on this major change with an
  `edgesOut` error; the lockfile was produced with
  `npm install --legacy-peer-deps`. `npm ci` is unaffected.)

**After remediation:** 224 unique packages checked; **2 findings
remain**, both reviewed and decided:

1. **picomatch@4.0.7 — GHSA-fc5q-39xc-vjpf (high): WITHDRAWN advisory.**
   GitHub withdrew it as "not a security issue". It is also dev-only
   (micromatch/vitest chain, never in the shipped app) and has no
   patched version. **Decision: no action — withdrawn; monitored.**
2. **zod@3.25.76 — GHSA-mrhx-c7xc-m3w5 (high): accepted + monitored.**
   The advisory describes memory exhaustion in **zod v4's**
   `handleArrayResult` when an oversized array is submitted to an
   _unconstrained_ array schema; its `< 4.6.6` range mechanically
   includes the v3 line we ship, but v3 does not contain the described
   code path. Our exposure is further limited: the only array schema in
   the codebase (`run_command` args) is length-capped (`.max(64)`), and
   tool inputs originate locally (the user's own model and UI), not from
   a network attacker. **Decision: accepted for v1.0.0; migrating to
   zod 4 is a deliberate future change with its own test pass, not a
   release-eve swap. Revisit immediately if a v3-specific advisory is
   published.**

**Direct-dependency licenses** (from each package's installed
`package.json`, 2026-12-01):

| Dependency             | Version | License      | Kind    |
| ---------------------- | ------- | ------------ | ------- |
| diff                   | 8.0.4   | BSD-3-Clause | runtime |
| react                  | 19.3.1  | MIT          | runtime |
| react-dom              | 19.3.1  | MIT          | runtime |
| zod                    | 3.25.76 | MIT          | runtime |
| @testing-library/dom   | 10.4.1  | MIT          | dev     |
| @testing-library/react | 16.3.3  | MIT          | dev     |
| @types/node            | 24.19.4 | MIT          | dev     |
| @types/react           | 19.3.3  | MIT          | dev     |
| @types/react-dom       | 19.3.0  | MIT          | dev     |
| @vitejs/plugin-react   | 5.2.0   | MIT          | dev     |
| electron               | 45.5.0  | MIT          | dev     |
| electron-builder       | 26.18.0 | MIT          | dev     |
| electron-vite          | 6.0.0   | MIT          | dev     |
| jsdom                  | 31.0.1  | MIT          | dev     |
| prettier               | 3.10.1  | MIT          | dev     |
| typescript             | 5.9.3   | Apache-2.0   | dev     |
| vite                   | 7.3.8   | MIT          | dev     |
| vitest                 | 4.1.12  | MIT          | dev     |

## v1.3 additions (context, instructions, attachments, ask_user)

- **Instruction files are data, not authority.** AGENTS.md/CLAUDE.md
  content is appended to the system prompt AFTER the base safety rules
  and is explicitly labelled as guidance that does not override them.
  The files are read from the workspace, its parents up to the git
  root, and `~/.forgeagent/`; nothing is created automatically.
- **Attachments obey the secret rule absolutely.** @mentions and file
  attachments are inlined only through `Workspace.readFile`, which
  refuses secret paths with a typed `SECRET_FILE` error before any
  provider call; an explicit secret-path check also runs first so a
  secret mention fails loudly instead of being treated as plain text.
  Image attachments must be `data:image/` URLs under a size cap.
- **ask_user cannot be answered by the machine.** The desktop broker
  resolves `null` (cancel) when no renderer is attached, the window
  closes, or the run is cancelled; the CLI cancels under
  `--yes`/`--no` or without a terminal. Cancellation aborts the run —
  no answer is ever invented. `update_plan` holds only session-local
  checklist state (no file or command access).
- **Compaction sends history to the already-configured provider**
  (the same endpoint the run itself uses — no new destination) and is
  audit-recorded; a failed summarization leaves the session untouched
  and is surfaced, not silently retried against another endpoint.

## v1.5 additions (MCP, subagents, slash commands, formatters)

- **MCP servers are user-configured third-party code.** A stdio server
  runs as a child process of the app with the user's own permissions —
  the same trust level as running it yourself in a terminal. The core
  controls what it can: the process is spawned with **no shell**, its
  environment is the secret-stripped environment (the `run_command`
  rule) **plus** the env configured for that server, it is started
  lazily, and it is killed on app exit and workspace close. Its stderr
  is drained but never logged (it could echo its environment).
- **MCP `env` values live in the settings store.** The MCP page stores
  each server's env in the local SQLite settings database — the user's
  own local DB, on their own machine, like the rest of their settings.
  They are **never** written to audit events, logs, tool results, or
  approval prompts (approval prompts show the tool name and arguments
  only). Treat the settings DB as sensitive if you put real tokens in
  a server's env.
- **MCP tool calls are an approval category (`mcp`).** Calls ask by
  default, with server, tool, and arguments shown. A server the user
  marks **Trusted** is auto-approved; Strict mode asks for every MCP
  call. A crashed server fails closed: its tools disappear from the
  run, calls return a typed `MCP_ERROR`, and only an explicit Restart
  (or config change) retries it.
- **Subagents inherit, never widen, authority.** A `task` child run
  gets the same workspace sandbox, the same approval policy (including
  Strict mode and the MCP/network categories), and the same secret
  refusal. It cannot spawn its own subagents (depth 1: the tool is not
  offered to the child and a call is refused). Parent ↔ child session
  linkage is recorded in the audit trail.
- **Slash commands are prompt templates, not code.** A command file's
  body only ever becomes task text for the already-configured model;
  it cannot execute anything by itself, and every tool call the model
  then makes still passes schema, policy, and sandbox. Files are read
  from the workspace's `.forgeagent/commands/` and
  `~/.forgeagent/commands/` only.
- **The formatter runs through the command machinery.** Prettier runs
  via `run_command` (classifier, approval policy, env stripping,
  timeout, caps) on the single edited file, preferring the
  workspace-local binary so nothing is downloaded. Its failure is
  non-fatal by design and is reported, never hidden.

## v1.7 additions (provider catalog, per-profile saved keys)

- **The provider catalog is data, not a whitelist.** The built-in
  presets (23 providers with baked-in OpenAI-compatible base URLs)
  only prefill the add-provider form; the base URL stays editable, a
  Custom provider takes any endpoint, and ForgeAgent still talks only
  to the endpoint the user picked — no preset is contacted until the
  user adds it and runs or scans against it.
- **Profile API keys live in the settings store.** A key saved on a
  profile is stored in the local SQLite settings database under its
  own entry (`provider.profileKeys`, keyed by profile id) — the user's
  own DB on their own machine, the same treatment as MCP server `env`
  values since v1.5. Treat the settings DB as sensitive if you save
  real keys. Deleting a profile deletes its key. The OS credential
  store remains unused (see below), so keys are stored unencrypted at
  rest in that DB — the same posture as the MCP env values, stated
  plainly rather than dressed up.
- **Keys never cross back.** The settings view carries only a
  per-profile `hasApiKey` boolean; the raw key is never sent to the
  renderer, never appears in the profiles list itself (profile records
  refuse an `apiKey` field), and is used only as the `Authorization:
  Bearer` header of that profile's model scans and chat runs.

## Not yet implemented (explicitly, not silently)

- OS credential-store storage for API keys — deferred (plan §10); keys are
  environment-only in M1–M3, session-memory-only in the M4 desktop app,
  and — since v1.7, by the owner's explicit direction — stored in the
  local settings database per provider profile (see the v1.7 section).
- Full `.gitignore` parsing — M2 uses the fixed exclusion list above.

Implemented since: approving a _specific external path_ (the PRD escape
hatch) arrived in v1.2 as the outside-access approval described above —
per-call, exact-path, read/write-specific, and never applicable to
secret files.

## Residual risks and limitations (honest list)

- The sandbox is **logical, not an OS sandbox**: a bug in path validation
  would matter, which is why traversal/symlink cases are regression-tested.
  ForgeAgent should not be run with OS privileges beyond the user's own.
- A user can approve a bad edit or a bad command. The diff-before-apply
  flow, stale checks, exact-command approval prompts, and risk flags
  reduce, but do not eliminate, that risk. Git remains the recovery path.
- Secret exclusion is pattern-based. A secret stored in an unusually named
  file (e.g. `notes.txt` containing a pasted key) is **not** detected —
  users must treat anything readable by a tool as model-visible.
- `node:sqlite` is experimental in Node 24; storage is isolated behind one
  module so it can be replaced without touching tools or agent-core.
- Windows path semantics (junctions, drive-letter casing) are verified
  only as far as the GitHub Actions `windows-latest` job exercises them
  (typecheck + full test suite on every push, plus the Milestone 5
  release workflow for packaging). `TESTING.md` records the current,
  dated verification status — trust it over this summary.
- Prompt injection cannot be "solved"; the mitigation is structural: injected
  text can only ever _request_ tool calls that still pass schema, policy,
  and sandbox. Under the v1.2 policy, in-workspace writes and
  workspace-local commands no longer wait for a human click — the human
  gate now stands exactly where the blast radius leaves the workspace
  or the machine: installs, publishing, privilege escalation,
  downloaded-code execution, credential/disk/shutdown operations, and
  every access outside the workspace. Strict mode restores the
  click-for-everything behaviour.

## Safe-use guidance

- Open only workspaces you intend the agent to see; everything readable in
  the workspace should be considered model-visible.
- Review diffs in the Review panel (in-workspace edits apply directly
  under the smart policy). If you want to approve every edit and command
  yourself, turn on Strict mode in Settings → Safety. Deny anything you
  do not recognise.
- Prefer a local model endpoint. If you configure a remote endpoint,
  understand that workspace content you let tools read will be sent to it.
- Keep the audit DB (`~/.forgeagent/forgeagent.sqlite`) private; it contains
  metadata about your projects (paths, tool names, timestamps).
