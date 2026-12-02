# ForgeAgent — Security

Threat model, permission rules, and honest limitations for the
Milestone 1–5 build (v1.0.0). Product-level requirements: PRD §11.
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
  canonical target must remain inside the root. `../` traversal, absolute
  paths outside the root, and symlink escapes are rejected with typed errors
  (`PATH_ESCAPE`, `SYMLINK_ESCAPE`) and covered by adversarial tests.
- **Secret exclusion by default.** `.env*`, `*.key`, `*.pem`, `*.p12`,
  `id_rsa*`, `id_ed25519*`, `credentials*`, `*.secret` are excluded from
  listing, reading, and search — so they cannot reach model context through
  any M2 tool. There is no override flag in M2 (conservative default).
- **Generated-directory exclusion.** `.git`, `node_modules`, `build`,
  `.gradle`, `dist`, `.next`, `out`, `vendor`, `.forgeagent` are not walked.
- **Approval-gated writes.** `apply_file_edit` executes only after an
  explicit approval decision via the `ApprovalHandler`. Denial leaves the
  target file byte-identical (tested). The CLI shows the exact unified diff
  before asking. There is no auto-approve configuration in M2.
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
- **Secrets hygiene.** API keys come from the environment, are never logged,
  never written to the audit DB, and are redacted if they appear in an error
  message from a server. The repository contains no credentials; `.gitignore`
  excludes `.env` and `*.sqlite`.
- **Auditability.** Every tool call, approval, and denial writes an
  `audit_events` row (tool, ok/failed, bounded secret-free summary).

## Command execution (implemented in Milestone 3, PRD FR-06)

- **Approval for every command.** `run_command` never executes without an
  explicit approval decision. The approval request shows the exact command
  and arguments, the resolved working directory, and the risk
  classification. Denial is a typed `APPROVAL_DENIED` and spawns nothing
  (tested: a denied command's side-effect file never appears).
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
  `--form`). Elevated is **surfaced, not blocked and never auto-approved**:
  the human sees it in the prompt and in the audit record and decides.
  Plain downloads and package installs (`npm install`) are standard.
- **Sandboxed cwd.** The working directory is resolved through the same
  canonical-path sandbox as file tools; an outside path is `PATH_ESCAPE`
  and nothing runs. (Commands themselves, once approved, run with the
  user's own OS privileges — the sandbox constrains ForgeAgent's file
  tools and the command's starting directory, not what an approved
  command's code chooses to do. Review approvals accordingly.)
- **Environment stripping.** Children receive `process.env` minus every
  variable matching `/KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i`, so
  `FORGEAGENT_API_KEY` and similar values never reach a command or its
  output (tested).
- **Bounds and kill.** Per-stream output caps (64 KB), a default 120 s
  timeout, and cancellation all terminate the **whole process tree**
  (`taskkill /T /F` on Windows, process-group `SIGKILL` on POSIX).
- **Checkpoints exclude secrets.** `create_checkpoint` snapshots only the
  files the workspace lister can see, so secret files and excluded
  directories are never copied into a git checkpoint tree or a backup
  (tested via `git ls-tree`). Git checkpoints use a temporary index file:
  the user's index, HEAD, branch, and working tree are untouched, and
  ForgeAgent **never** auto-commits to a branch, auto-pushes, resets, or
  discards user work (Master Prompt §7).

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
- **API keys in the desktop app.** A key entered in Settings is held only
  in main-process memory for the session. It is never written to SQLite
  (the settings handler refuses any key-like settings key outright),
  never logged, never audited, and never sent back to the renderer — the
  UI learns only "a key is set / not set". It is gone when the app exits.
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

## Not yet implemented (explicitly, not silently)

- OS credential-store storage for API keys — deferred (plan §10); keys are
  environment-only in M1–M3, and session-memory-only in the M4 desktop app.
- Approving a _specific external path_ (PRD escape hatch) — not implemented;
  outside-workspace access is simply denied in M2.
- Full `.gitignore` parsing — M2 uses the fixed exclusion list above.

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
  sandbox, and — for writes — human approval.

## Safe-use guidance

- Open only workspaces you intend the agent to see; everything readable in
  the workspace should be considered model-visible.
- Review every diff before approving. Deny anything you do not recognise.
- Prefer a local model endpoint. If you configure a remote endpoint,
  understand that workspace content you let tools read will be sent to it.
- Keep the audit DB (`~/.forgeagent/forgeagent.sqlite`) private; it contains
  metadata about your projects (paths, tool names, timestamps).
