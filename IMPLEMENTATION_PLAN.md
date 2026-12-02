# ForgeAgent — Implementation Plan

**Version:** 1.0 · **Date:** 2026-12-01 · **Status:** Approved by Salman ("ঠিক, শুরু করো", 2026-12-01)
**Product contract:** `PRD.md` (PRD v1.0). Where this plan and the PRD conflict, the PRD wins.

---

## 1. What was inspected before writing this plan

- `MASTER_PROMPT.md` and `PRD.md` read in full (2026-12-01).
- Target directory `~/workspace/forgeagent/` did not exist — this is a greenfield
  repository, so there is no existing architecture to migrate or preserve.
- Runtime on the build machine: Node.js v24.22.1, npm 10.9.4, git 2.43 (Linux VM).
  The product target remains **Windows 10/11 first** per PRD §6; the code is
  written cross-platform (no OS-specific APIs in the core) so the CLI runs and is
  tested here, while Windows packaging is a Milestone 5 activity.
- **Distribution/verification route (Salman's decision, 2026-12-01):** the
  same GitHub route as MobileHost — the repo is pushed to GitHub and GitHub
  Actions verifies every push. `.github/workflows/ci.yml` runs `npm ci`,
  `tsc --noEmit`, and the vitest suite on Node 24 on **both ubuntu-latest and
  windows-latest**. The windows-latest job is the standing Windows
  verification mechanism while the dev VM is Linux; in Milestone 5 the
  Electron Windows packaging will also run on windows-latest and ship via
  GitHub Releases. (The repo push itself happens after the Milestone 1–2
  report, with Salman's approval; until then the commit stays local and CI
  has not run.)
- No local AI model endpoint (Ollama / LM Studio) exists on this machine.
  Consequence: the **real local-model connection test is NOT RUN** in
  Milestones 1–2 and is recorded as such in `TESTING.md`. The OpenAI-compatible
  adapter is instead verified against a local stub HTTP server in tests.

## 2. Decisions already made (locked, not re-litigated)

| Decision                | Choice                                                               | Source                     |
| ----------------------- | -------------------------------------------------------------------- | -------------------------- |
| Product name            | **ForgeAgent** (PRD placeholder kept)                                | Salman, 2026-12-01         |
| Desktop framework       | **Electron + React** — one framework only, Milestone 4               | Salman, 2026-12-01         |
| Execution surface order | **CLI first**, desktop wraps the same core                           | PRD §6, Master Prompt §4   |
| Language / runtime      | TypeScript (strict) on Node.js LTS (developed on Node 24)            | PRD §6                     |
| Local model default     | OpenAI-compatible local endpoint; **no silent cloud fallback, ever** | PRD §5, Master Prompt §2.9 |

## 3. Architecture and module boundaries

Single npm package (the desktop app landed in Milestone 4 inside the same
package, as planned — no monorepo split was needed), with strict internal
module folders under `src/`:

| Module     | Folder            | Responsibility                                                                                                                                              | May depend on                           |
| ---------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| shared     | `src/shared/`     | Typed errors, config loading, structured logger, size limits                                                                                                | nothing                                 |
| providers  | `src/providers/`  | `ModelProvider` interface, OpenAI-compatible adapter, mock provider for tests                                                                               | shared                                  |
| workspace  | `src/workspace/`  | Canonical-path sandboxing, safe list/read/search, manifest detection, unified diff                                                                          | shared                                  |
| policy     | `src/policy/`     | Permission model, risk classification, approval handler contract                                                                                            | shared                                  |
| git        | `src/git/`        | `git status` / `git diff` via argument-array process spawn, bounded output                                                                                  | shared, workspace                       |
| storage    | `src/storage/`    | SQLite (sessions, audit events, settings) + migrations                                                                                                      | shared                                  |
| tools      | `src/tools/`      | The 12 PRD tools: strict schemas, structured results, audit recording                                                                                       | shared, workspace, policy, git, storage |
| agent-core | `src/agent-core/` | Bounded tool loop: validate → policy → approve → execute → report; cancellation                                                                             | providers, tools, policy, storage       |
| cli        | `src/cli/`        | Command-line surface over agent-core/tools; interactive approval prompts                                                                                    | all of the above                        |
| desktop    | `src/desktop/`    | Electron + React UI over the same core: main process + `DesktopCore` handlers + `ApprovalBroker`, sandboxed preload bridge, React renderer (no Node access) | agent-core, tools, storage, shared      |

Rules: modules never reach sideways into each other's internals; the CLI and the
desktop UI contain **no** business logic of their own — they call tools /
agent-core. Repository files, command output and model output are treated as
untrusted data everywhere (PRD §11).

## 4. Provider interface and local-model connection approach

```ts
interface ModelProvider {
  readonly id: string;
  readonly isLocal: boolean; // derived from endpoint host, shown to the user
  testConnection(): Promise<ConnectionReport>; // GET {baseUrl}/models
  complete(req: CompletionRequest, signal?: AbortSignal): Promise<CompletionResponse>;
}
```

- **OpenAI-compatible adapter** (`src/providers/openai-compatible.ts`): plain
  `fetch` against `{baseUrl}/chat/completions` and `{baseUrl}/models`.
  Configurable `baseUrl` + `model` (config file / env `FORGEAGENT_PROVIDER_URL`,
  `FORGEAGENT_MODEL`). Default base URL is LM Studio's local default
  `http://127.0.0.1:1234/v1`; nothing is assumed to be installed.
- **Local vs remote labelling:** the adapter classifies the endpoint host
  (loopback / private LAN = local; anything else = remote) and the CLI prints
  that label. A remote endpoint is only ever used when the user explicitly
  configured it — there is **no code path that falls back from a local endpoint
  to a remote one**.
- **Capability honesty:** tool-calling support cannot be reliably probed from
  `/models`, so `testConnection` reports tool calling as `unknown` with a
  warning rather than guessing. If a server rejects a request that includes
  tools, the adapter surfaces a typed `ProviderError` — the agent loop then
  reports the failure instead of pretending (PRD FR-10 manual-guidance mode is
  a Milestone 3 refinement).
- **Mock provider** (`src/providers/mock.ts`): scripted responses (text,
  tool calls, errors) used only by tests and the CLI's `--mock` demo path. It is
  never presented as a real model.
- API keys, if configured, are read from the environment only, are never
  written to logs, audit rows, or model context, and are redacted from errors.

## 5. Tool schemas and permission model

### 5.1 Tools (PRD §10) — status after Milestone 3

| Tool                    | Risk            | Approval                  | M2 status                                                                                                                                                                                                                                                                             |
| ----------------------- | --------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_files`            | read            | no                        | **Implemented + tested**                                                                                                                                                                                                                                                              |
| `read_file`             | read            | no                        | **Implemented + tested** (size-capped)                                                                                                                                                                                                                                                |
| `search_files`          | read            | no                        | **Implemented + tested** (bounded results)                                                                                                                                                                                                                                            |
| `read_project_manifest` | read            | no                        | **Implemented + tested**                                                                                                                                                                                                                                                              |
| `propose_file_edit`     | read (no write) | no                        | **Implemented + tested** (returns diff + proposal id)                                                                                                                                                                                                                                 |
| `show_diff`             | read            | no                        | **Implemented + tested** (real unified diff)                                                                                                                                                                                                                                          |
| `apply_file_edit`       | write           | **yes — explicit**        | **Implemented + tested** (denied ⇒ file untouched; stale ⇒ refused)                                                                                                                                                                                                                   |
| `get_git_status`        | read            | no                        | **Implemented + tested**                                                                                                                                                                                                                                                              |
| `get_git_diff`          | read            | no                        | **Implemented + tested**                                                                                                                                                                                                                                                              |
| `request_user_approval` | meta            | —                         | **Implemented + tested**                                                                                                                                                                                                                                                              |
| `run_command`           | execute         | yes — every command (MVP) | **Implemented + tested (Milestone 3).** No shell (`spawn`, `shell: false`), sandbox cwd, secret-stripped environment, per-stream output caps, timeout with process-tree kill, cancellation via the run's AbortSignal, risk classification surfaced in the approval request.           |
| `create_checkpoint`     | write (git)     | yes                       | **Implemented + tested (Milestone 3).** Git workspaces: commit on `refs/forgeagent/checkpoints/<id>` via a temporary index (HEAD/branch/index/working tree untouched). Non-git: bounded backup under `.forgeagent/checkpoints/<id>/` with a SHA-256 manifest. Secrets never included. |

Every tool: zod-validated strict input schema, canonical-path checks, bounded
input/output sizes, structured result (`{ ok: true, data }` /
`{ ok: false, error: { code, message } }`), and an audit event per call.

### 5.2 Permission model (PRD §5, §11; Master Prompt §2.10–2.14)

- **read** (list/read/search/manifest/diff/git reads): allowed inside the
  workspace sandbox; secrets are excluded (see §5.3).
- **write** (apply_file_edit): requires explicit user approval through an
  `ApprovalHandler` callback. In the CLI this is an interactive y/N prompt
  showing the exact diff; `--yes` on the command line is an explicit,
  user-typed approval for that single invocation (documented in README).
  There is no silent/auto approval path.
- **execute** (run_command): implemented in Milestone 3 — approval for
  _every_ command (no allowlist auto-approval in the MVP), with the exact
  command, resolved cwd and risk classification shown in the approval
  request; timeout, per-stream output caps, process-tree kill, and
  cancellation are enforced. Elevated-risk commands (recursive/forced
  deletion, disk/format tools, privilege escalation, shutdown, credential
  access, destructive git operations, network uploads) are flagged in the
  approval request and audit record; the human decides — elevated never
  auto-blocks and never auto-approves.
- **outside workspace**: always denied by the sandbox in M1–M2. The PRD's
  "explicitly approve a specific external path" escape hatch is deliberately
  **not** implemented yet — denial is the conservative default.
- Approvals and denials are recorded as audit events.

### 5.3 Sandbox and secret exclusion

- Workspace root is canonicalised (`realpath`) at open time. Every requested
  path is resolved against the root; the canonical target must stay inside the
  root — `../` traversal and symlink escapes are rejected with typed errors.
- Default directory exclusions: `.git`, `node_modules`, `build`, `.gradle`,
  `dist`, `.next`, `out`, `vendor`, `.forgeagent`.
- Default secret exclusions (never listed as readable, never read, never sent
  to a model): `.env`, `.env.*`, `*.key`, `*.pem`, `*.p12`, `id_rsa*`,
  `id_ed25519*`, `credentials`, `credentials.*`, `*.secret`. Listing shows
  directories only for these; file entries for secrets are omitted entirely.

## 6. Database schema (SQLite)

Implemented with **Node 24's built-in `node:sqlite`** (`DatabaseSync`) — no
native dependency to compile, which keeps installs reliable on low-resource
machines and on Windows. Trade-off (documented): `node:sqlite` is still
flagged experimental in Node 24 and prints a startup warning; if it is removed
or changes, the storage module is the only file that needs to change.

```sql
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, workspace_root TEXT,
  title TEXT
);
CREATE TABLE audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT, ts TEXT NOT NULL,
  kind TEXT NOT NULL,            -- tool_call | approval | session
  tool TEXT,                     -- tool name when kind = tool_call
  summary TEXT,                  -- short, secret-free description
  ok INTEGER,                    -- 1 success / 0 failure / NULL n-a
  detail TEXT                    -- JSON, bounded, never contains file contents or secrets
);
CREATE TABLE settings ( key TEXT PRIMARY KEY, value TEXT );
```

Default DB location: `~/.forgeagent/forgeagent.sqlite` (override with
`--db` / `FORGEAGENT_DB`). The DB never stores file contents, API keys, or
command output — only metadata and bounded summaries.

## 7. Validation library choice

**zod** — maintained, the de-facto standard for strict runtime schemas in
TypeScript, and it gives precise, structured validation errors that map
directly onto tool error results. If zod ever fails to install in a target
environment, the fallback is hand-rolled validators behind the same
`Tool.inputSchema` interface (not needed on this machine — zod installed
cleanly).

Other dependencies, all maintained and deliberately few: `diff` (unified
diffs), `typescript`, `vitest`, `prettier`, `@types/node`, `@types/diff`.

## 8. Testing strategy

- **Unit/integration (vitest)** in `tests/`: path traversal (`../`, absolute
  outside paths), symlink escape, secret-file exclusion from list/read/search,
  invalid tool inputs (structured errors, no throws escaping), provider error
  handling (stub HTTP server: success, HTTP 500, malformed JSON, unreachable),
  approval-denied edit leaves the file byte-identical, approved edit applies
  and `show_diff` output matches, stale-proposal refusal, git status on a real
  temp repo and on a non-repo, audit events recorded for tool calls and
  approvals, agent loop with the mock provider (tool call → result → final
  answer; malformed tool call handled; iteration cap respected).
- **Type check:** `tsc --noEmit` must be clean under `strict`.
- **Format:** `prettier --check` (formatting configured from the start).
- **CLI smoke test:** run the built CLI against a temp workspace
  (list/read/search/edit with scripted approval) and record actual output.
- **Real local-model connection test: NOT RUN** — no Ollama/LM Studio endpoint
  exists on this machine. It stays NOT RUN until an endpoint is available;
  nobody may report it as passed before then.
- Failed tests are fixed, never weakened or deleted to go green.

## 9. Phases and acceptance criteria

| Phase (PRD §14)                   | Master-prompt milestone | Scope in this build                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 0 — Foundation              | Milestone 1             | This plan, TS setup, config/errors/logging, provider + tool interfaces, storage.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Phase 1 — CLI agent MVP           | Milestone 2             | Workspace sandbox, read/list/search tools, propose→diff→approve→apply, git status/diff, audit, CLI, mock-provider agent loop.                                                                                                                                                                                                                                                                                                                                                                                                          |
| Phase 2 — Build/test intelligence | Milestone 3             | `run_command` (approval-gated, caps, cancellation), `create_checkpoint`, project check-command detection, bounded repair loop. **Built 2026-12-01** — see TESTING.md for the verification status (mock-driven repair tests; a repair loop driven by a real model remains NOT RUN).                                                                                                                                                                                                                                                     |
| Phase 3 — Desktop application     | Milestone 4             | Electron + React UI over the same core: typed IPC contract, ApprovalBroker (pending approvals resolve deny on window close/cancel), persisted settings (provider/theme) with session-only API keys, session history + audit views. **Built 2026-12-01** — see TESTING.md (headless boot smoke PASS; GUI visual verification NOT DONE — no inspectable display in the dev environment).                                                                                                                                                 |
| Phase 4 — Hardening               | Milestone 5             | Adversarial test expansion, dependency review, Windows packaging, acceptance run. **Done locally (v1.0.0) except CI release verification** — 19-test adversarial suite (2 defects found & fixed), dependency review vs the GitHub Advisory DB, electron-builder NSIS config + `release.yml` workflow, `SETUP.md`, `ACCEPTANCE.md` (9/12 PASS; criteria 2/3/7 NOT RUN — no real model endpoint in the dev environment). The windows-latest release run closes after push; the real-model items close on Salman's PC — see `TESTING.md`. |
| Phase 5 — Optional extensions     | —                       | Out of scope until MVP acceptance.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

**Milestone 1+2 acceptance (this build):** docs complete; `tsc --noEmit`
clean; full vitest suite green; CLI can open a workspace, list/read/search it,
and complete a propose→diff→approve→apply edit on a temp workspace; audit rows
exist for those actions; PRD acceptance criteria 1, 3 (via mock provider +
real file tools), 4, 5, 8, 10, 11 demonstrably covered by tests; criteria 2,
6, 7, 9, 12 remain open (2 = NOT RUN, 6/7/9/12 complete only with
Milestone 3's command runner) and are reported as open — not as passed.

## 10. Known risks and unresolved decisions

- **Local model tool-calling quality** (PRD §16): mitigated by strict schema
  validation + typed errors in the loop; manual-guidance mode lands in M3.
- **`node:sqlite` experimental status**: isolated behind `src/storage/`;
  fallback would be `better-sqlite3` (native build) — not introduced now.
- **Windows verification gap**: this build machine is Linux. Core logic is
  OS-agnostic and path handling uses `path.resolve`/`realpath`. Mitigation
  (Salman, 2026-12-01): GitHub Actions CI runs typecheck + the full test
  suite on **windows-latest** on every push, so Windows path semantics are
  exercised continuously once the repo is pushed; Windows Electron
  packaging runs on the same runner in Milestone 5 and ships via GitHub
  Releases. Until the first push, Windows behaviour is **not verified** and
  is reported that way.
- **Product name**: "ForgeAgent" is the PRD's placeholder; Salman confirmed
  keeping it for now (2026-12-01). A rename later is a branding change, not an
  architecture change.
- **OS credential store for API keys**: PRD FR-02 asks for it; M1–M2 read keys
  from the environment only and never persist them. A credential-store
  integration is deferred to Milestone 4/5 and recorded here as an open item,
  not silently dropped.
- **`.gitignore` respect**: M2 implements the fixed exclusion list; full
  `.gitignore` parsing remains deferred beyond Milestone 3 (checkpoints
  snapshot exactly the lister-visible files, using `git add -f` against a
  temporary index, so gitignored-but-visible files are included while
  secrets and excluded directories never are).
