# ForgeAgent — PRD Acceptance Run (Milestone 5)

**Version under test:** 1.0.0 · **Date:** 2026-12-01 · **Suite:** 97/97
tests passing locally (Node v24.22.1, Linux) — see `TESTING.md` for the
full gate list.

Rules used (Master Prompt §11/§14, PRD §17): a criterion is **PASS**
only with concrete automated or executed evidence. Where the full form
of a criterion needs a real local model endpoint — which does not exist
on the development VM — the status is **NOT RUN**, the partial evidence
is cited, and the exact step that closes it is named. Nothing below is
marked passed on the basis of code inspection alone.

## PRD §13 — MVP acceptance criteria (quoted verbatim)

### 1. "User can select a workspace and inspect its file tree."

**Status: PASS.**
Evidence: `Workspace.open` + sandboxed listing are exercised by
`tests/workspace.test.ts` and `tests/tools.test.ts` (`list_files`);
one-level tree listing by the Milestone 4 desktop handler tests
(`tests/desktop-handlers.test.ts`, secret files and excluded dirs
hidden); CLI `list` smoke test (TESTING.md, Milestones 1+2). Desktop
sidebar renders the same listing (renderer smoke tests +
`FORGE_SMOKE_OK` headless boot, TESTING.md Milestone 4).

### 2. "User can connect to a local OpenAI-compatible model endpoint."

**Status: NOT RUN** (real endpoint).
Partial evidence: the adapter is verified against a local stub
OpenAI-compatible HTTP server — `tests/provider.test.ts`:
"testConnection succeeds and lists models; tool calling stays
'unknown'", plus HTTP 500 / malformed JSON / unreachable-host cases;
the CLI `test-connection` smoke test reported a dead endpoint honestly
(`ok: false`, exit 1). No LM Studio/Ollama server exists on the
development VM, so no _real_ endpoint has ever answered.
**To close:** on Salman's Windows PC, start LM Studio's local server
(or Ollama), set the model id, and run Test connection per `SETUP.md`
§2 — a real `ok: true` report with the served model listed closes this
criterion.

### 3. "User can ask the agent to explain a project using actual project files."

**Status: NOT RUN** (real model).
Partial evidence: the full loop — model tool call → **real** file tools
on a real workspace → tool result → final answer — is driven end-to-end
by scripted providers in `tests/agent.test.ts` and by the CLI
`ask --mock` smoke test, whose output is explicitly labelled as coming
from the mock provider, not a real model. The file-reading half is
therefore proven; the explaining half needs a real model's output.
**To close:** with criterion 2 satisfied, run `ask` (or the desktop
chat) with "Explain this project's structure" on any real project and
confirm the answer cites the actual files.

### 4. "Agent can propose and apply a small multi-file change."

**Status: PASS.**
Evidence: `tests/tools.test.ts` — "applies an approved replace edit and
the diff matches the change" (existing file) and "creates a new file
through an approved proposal" (second file, new path), both through the
propose → diff → approve → apply pipeline; `tests/repair-loop.test.ts`
applies a further edit mid-run as part of a fix. Every application is
approval-gated and stale-checked (see criterion 5 and the adversarial
suite).

### 5. "User can inspect a diff before accepting changes."

**Status: PASS.**
Evidence: `tests/tools.test.ts` asserts the proposal's unified diff and
that `show_diff` returns the identical diff before apply; the CLI prints
the diff and waits for y/N (Milestones 1+2 smoke); the desktop approval
card renders the same diff with Approve/Reject (Milestone 4,
`tests/desktop-renderer.test.tsx` + ApprovalBroker tests). Denial leaves
the file byte-identical (`tests/tools.test.ts`, adversarial suite).

### 6. "Agent can run an approved test/build command and display actual output."

**Status: PASS.**
Evidence: `tests/run-command.test.ts` — "runs an approved command and
captures stdout with exit code 0" (real child process, real output,
real exit code), timeout and output-cap cases; CLI `check` smoke tests
with a passing script (printed exit 0 + PASS, CLI exit 0) and a failing
script (exit 1 + FAIL, CLI exit 1) — TESTING.md, Milestone 3. Output
shown is the captured process output, never a prediction.

### 7. "Agent can use test output to propose a fix and re-run the test."

**Status: NOT RUN** (real model).
Partial evidence: `tests/repair-loop.test.ts` drives the real tool
pipeline with a scripted provider: failing check → propose/apply edit →
re-run → `checks.status: "passed"` with real attempt counts and real
exit codes; an endlessly failing loop stops at the repair bound
(`stopReason: "repair_limit"`); no commands ⇒ `"not_run"`. The loop,
the counting, and the honesty of the summary are proven; the _model's_
diagnosis step is not.
**To close:** with criterion 2 satisfied, give the agent a project with
a failing test on Salman's PC and let it run the repair loop against
the real model.

### 8. "File tools cannot escape the workspace in automated tests."

**Status: PASS.**
Evidence: `tests/paths.test.ts` (traversal, absolute outside paths,
symlink escape) and the Milestone 5 adversarial suite
(`tests/adversarial.test.ts`): `../` chains, absolute Windows drive and
UNC paths, backslash traversal, null-byte names, trailing dot/space
names, mid-path symlinks, and symlink loops — every case rejected with
a typed error or provably contained, at both the resolver and the tool
layer. Secret-named files are additionally unreachable by list/read/
search in the same suite.

### 9. "Destructive commands require approval."

**Status: PASS.**
Evidence: in the MVP **every** command requires approval —
`tests/run-command.test.ts` "approval denied ⇒ nothing executes
(marker file is never created)"; the adversarial approval-bypass block
repeats this under the deny-all default for commands, edits, and
checkpoints with zero side effects. Destructive classes (recursive
deletion, disk/format tools, privilege escalation, shutdown,
credential access, destructive git, network uploads) are additionally
classified **elevated** and surfaced in the approval request and audit
record — `classifyCommand` unit tests in `tests/run-command.test.ts`.

### 10. "No remote provider is used unless explicitly configured and selected."

**Status: PASS.**
Evidence: the adapter talks only to its configured base URL — there is
no fallback code path (adapter design, `src/providers/
openai-compatible.ts`); the default configuration is LM Studio's local
URL. Local vs remote is classified from the host and displayed;
`tests/adversarial.test.ts` verifies a remote endpoint reports
`isLocal: false` and carries the explicit REMOTE warning in its
connection report, and that non-http(s) URLs are rejected outright.
`tests/provider.test.ts` covers the local classification against the
stub server.

### 11. "Session and audit history persist locally."

**Status: PASS.**
Evidence: sessions and audit events are stored in SQLite
(`~/.forgeagent/forgeagent.sqlite`) by `ForgeStore`; persistence across
instances is proven by the Milestone 4 settings round-trip test over a
real store file (`tests/desktop-handlers.test.ts`), and audit recording
is asserted inside the tool suites themselves (e.g.
`tests/run-command.test.ts` checks the approval audit row;
`tests/adversarial.test.ts` scans **all** audit rows for the planted
canary secret and finds none). History can be inspected and cleared
(desktop History view / `clearHistory`).

### 12. "Automated tests cover path validation, permissions, tool schemas, provider errors, and cancellation."

**Status: PASS.**
Evidence, by area: path validation — `tests/paths.test.ts`,
`tests/adversarial.test.ts`; permissions — approval tests in
`tests/tools.test.ts`, `tests/run-command.test.ts`,
`tests/checkpoint.test.ts`, the adversarial bypass block, and
`tests/desktop-approval-broker.test.ts`; tool schemas — invalid inputs
return structured `INVALID_INPUT` results via the single `runTool`
validation path (asserted in the adversarial bounds block and the
Milestone 1–3 suites); provider errors — `tests/provider.test.ts`
(HTTP 500, malformed JSON, unreachable host, missing model id) plus the
adversarial provider block; cancellation — `run_command` honours the
run AbortSignal through the same process-tree kill path as its timeout
(Milestone 3), the agent loop's stop reasons are tested in
`tests/agent.test.ts` / `tests/repair-loop.test.ts`, and cancelling a
desktop run still delivers its completion
(`tests/desktop-handlers.test.ts`).

### Summary

**9 of 12 criteria PASS. Criteria 2, 3, and 7 are NOT RUN** — each is
blocked by the same single fact: no real local model endpoint exists in
the development environment. Their machinery is verified against stub
servers and scripted providers; their full form closes with one session
on Salman's Windows PC following `SETUP.md` §2–3.

## Master Prompt §14 — final acceptance gate

| Gate item                                                            | Status          | Evidence / note                                                                                                                                                                                    |
| -------------------------------------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The PRD MVP acceptance criteria are met                              | **NOT MET YET** | 9/12 PASS; 2, 3, 7 NOT RUN (real-model items above)                                                                                                                                                |
| The core workflow works against a real local OpenAI-compatible model | **NOT RUN**     | No endpoint on the dev VM; stub-server + mock evidence only                                                                                                                                        |
| File boundary and command safety tests pass                          | PASS            | Full suite 97/97 incl. the 19-test adversarial suite                                                                                                                                               |
| The app can recover from provider errors and cancellation            | PASS            | Typed provider errors (never fake success); cancellation via AbortSignal in the loop, command runner, and desktop broker; checkpoint restore proven end-to-end in the adversarial suite            |
| The UI reflects real tool activity and actual results                | PASS            | Renderer renders the core's real event stream and audit data (renderer smoke tests; headless boot smoke `FORGE_SMOKE_OK`). **Visual QA: NOT DONE** — no inspectable display in the dev environment |
| Installation and troubleshooting documentation is complete           | PASS            | `SETUP.md` (installer, SmartScreen, LM Studio/Ollama, first run, troubleshooting table) + `README.md`                                                                                              |
| No secrets or unrelated user changes are included                    | PASS            | Canary-secret test scans tool results, checkpoints, and audit rows; this milestone's diff contains only ForgeAgent files; secret files are excluded by design and by `.gitignore`                  |

**Bottom line:** ForgeAgent v1.0.0 is release-ready as a build —
packaged, hardened, and documented — but it must **not** be called
fully production-ready until criteria 2, 3, and 7 are closed with a
real local model on Salman's machine.

## Addendum — v1.2 approval-policy change (2026-12-02, owner-directed)

The §13 criteria above were written and run against the v1.0 approval
rule — *every file edit and every terminal command requires an explicit
approval*. On 2026-12-02 the product owner (Salman) directed a change
to that rule, implemented in v1.2.0 as the **smart approval policy**:

- Inside the open workspace, file edits and workspace-local,
  non-installing commands no longer ask; they apply/run directly, with
  the diff still produced, the decision audited (`decision: "auto"`),
  and checkpoints unaffected.
- Approval is still required for installs/adds (including global),
  privilege escalation, download-and-execute patterns, publishing and
  deploys, network uploads, disk/shutdown/credential categories,
  commands referencing paths outside the workspace, any file-tool
  access outside the workspace (per-call `outside_access` approval),
  and checkpoints.
- Secret files remain refused outright everywhere; no approval can
  override that refusal (unchanged invariant).
- **Strict mode** (`safety.strictApprovals`, default off) restores the
  exact pre-v1.2 ask-everything behaviour.

**Supersession note.** Criteria and gate items whose evidence text
describes the old rule (notably the §13 approval-related wording and
the §14 "File boundary and command safety tests pass" row) are
**superseded for the approval-gating parts only** by this addendum:
the same properties are now verified under the new policy by
`tests/approval-policy.test.ts` (the full auto/ask matrix),
`tests/outside-access.test.ts` (grant, refusal, secret refusal), and
the deliberately updated denial tests running in Strict mode
(`tests/run-command.test.ts`, `tests/tools.test.ts`,
`tests/adversarial.test.ts`). The boundary, secret-exclusion,
stale-proposal, checkpoint, and audit properties themselves are
unchanged and still pass. The v1.0 run record above is **not**
rewritten — it stands as the record of what was verified for v1.0.0.

Criteria 2, 3, and 7 remain **NOT RUN** (real local model required),
unchanged by this addendum.

## Addendum — v1.3 context & loop fundamentals (2026-12-02)

Phase 1 of the post-v1.2 roadmap, verified by `tests/phase1.test.ts`
(21 tests) plus 4 new renderer tests in `tests/desktop-renderer.test.tsx`:

- **AGENTS.md loading**: global + parent-chain (git root down) +
  workspace root order; CLAUDE.md fallback only when no root AGENTS.md;
  ~32 KB budget with truncation note; loaded files surfaced in the UI
  (workspace instructions line + Review tab) and in `WorkspaceInfo`.
- **Context meter + compaction**: chars/4 estimate, provider-reported
  usage preferred when returned; per-profile `contextWindow` (default
  32768, validated 1024–10,000,000, editable in Providers);
  auto-compaction at run start past 85% (system + summary + last 6
  messages verbatim, audit event, session marked compacted); manual
  Compact now; summarization failure → run proceeds uncompacted with
  the failure flagged on the result and in the audit log.
- **@mentions + attachments**: mention extraction + inlining through
  the sandboxed reader; secret files refused (`SECRET_FILE`) before
  any provider call, for mentions and explicit attachments alike;
  images sent as OpenAI-style image parts by the provider adapter.
- **`update_plan` (#14)**: strict schema (≤50 items), per-session
  PlanStore round-trip, checklist card rendering from tool results.
- **`ask_user` (#15)**: answer returns as the tool result; cancel (or
  no UI attached) aborts the run with stopReason `aborted`;
  QuestionBroker mirrors the ApprovalBroker invariants (no default
  answer, stale ids ignored, cancel-all on window close/run cancel).

Honest limits: compaction and ask_user are verified with the scripted
mock provider and broker unit tests, not a real model (criteria 2, 3, 7
remain NOT RUN, unchanged). Token counts are estimates unless the
endpoint reports usage. Session history for compaction lives in the
desktop main process / single CLI invocation — it is not persisted to
SQLite across app restarts.

## Addendum — v1.4 coding power (2026-12-02)

Verified by 31 new tests in `tests/phase2.test.ts` (27) and
`tests/desktop-renderer.test.tsx` (4 new):

- **Diagnostics (#16)**: detection matrix (typecheck script →
  `npm run typecheck`; tsconfig + typescript dependency →
  `npx tsc --noEmit`; lint script; eslint config; empty workspace →
  no check, reported honestly). The tool runs the detected check
  through run_command and reports clean/errors with an error count.
  Post-edit integration: a scripted provider proposes + applies an
  edit, the automatic diagnostics run feeds a "passed"/"FAILED … error
  TS2304" note back into the conversation, and the checks summary +
  repair-loop counters follow the real outcome.
- **Web tools (#17, #18)**: tested against a local stub HTTP server
  only — no live internet in tests. HTML→text strips scripts/styles
  and decodes entities; the 512 KB cap truncates with `bytes` reported;
  a denied network approval issues zero requests; non-http URLs are
  INVALID_INPUT; search parses the DuckDuckGo result markup (redirect
  hrefs unwrapped, snippets paired) via the `FORGEAGENT_SEARCH_URL`
  override, and a 403 from the endpoint is a typed NETWORK_ERROR.
- **Plan mode**: a scripted provider's apply_file_edit and run_command
  calls are refused with PLAN_MODE (file untouched, refusal audited),
  list_files still works, and the provider is only offered the
  read-only tool definitions. Renderer: the toggle persists via
  setMode, runs carry the mode, and a finished plan offers "Build this
  plan", which re-runs in Build mode with the plan as the task.
- **Session resume**: store round-trip (system messages dropped, 500 ×
  32 KB bounds, clearHistory removes messages); DesktopCore resume
  restores messages + the per-session persisted mode across instances
  and reports pre-v1.4 sessions as audit-only (`hasMessages: false`);
  CLI `ask` saves its session id + messages and `--resume` reloads
  them (unknown id → NOT_FOUND, exit 1); `ask --plan` runs in Plan
  mode.

Honest limits: as before, everything is verified with scripted/mock
providers and a stub HTTP server, not a real model or the live
DuckDuckGo endpoint (criteria 2, 3, 7 remain NOT RUN, unchanged).
Diagnostics error counts are line-based heuristics over the check's
output (exact for tsc-style `error TS####` lines); the authoritative
signal is the check's exit code. The web_search endpoint override
(`FORGEAGENT_SEARCH_URL`) exists for mirrors/testing; the default is
DuckDuckGo's HTML endpoint, which may block automated requests — that
case surfaces as NETWORK_ERROR by design.

## Addendum — v1.5 extensibility (2026-12-02)

Verified by 17 new tests in `tests/phase3.test.ts`:

- **MCP client**: against a fixture MCP server written for the tests
  (a local Node script speaking stdio JSON-RPC with `echo` and `fail`
  tools): connect + initialize + tools/list, namespaced definitions
  (`mcp__echo__echo`), a successful call, an `isError` result as a
  typed `MCP_ERROR`, trust gating (untrusted + denied user →
  `APPROVAL_DENIED` with nothing executed; trusted + denied user →
  auto-approved and executed; Strict-mode policy unit), and the crash
  path (server exits at start → marked failed with the typed error,
  calls fail `MCP_ERROR`, Restart retries). The streamable-HTTP
  transport is covered against a local stub HTTP MCP endpoint
  (initialize/list/call with session header). An end-to-end agent run
  with a scripted provider calls an MCP tool and is offered its
  definition alongside the static tools. Desktop: settings validation
  (bad names with `__`, unknown fields, http-without-url refused),
  persistence, manager wiring, and Restart through `DesktopCore`.
- **task tool (#19)**: a scripted parent delegates; the child session
  is created with `parent_session_id` set, audit events link both
  sessions, the child's summary returns as the tool result, the child
  is never offered the task tool and its attempted nested call is
  refused `LIMIT_EXCEEDED`; in Plan mode the tool is refused
  `PLAN_MODE` and no child is spawned. Registry count is now 19.
- **Slash commands**: discovery from workspace + global dirs
  (workspace wins a name clash), frontmatter description parsing, and
  `$ARGUMENTS` expansion (including the no-placeholder append rule);
  `DesktopCore.listCommands` merges built-ins with custom commands.
- **Formatters**: detection by dependency and by config file; a
  fixture project with a local Prettier binary is formatted after
  `apply_file_edit` (file content gains the formatter's marker, a
  "formatted" Activity event fires); a failing formatter leaves the
  edit applied, finishes the run, and reports the failure to the model
  and Activity; `formatters.auto` off runs nothing.

Honest limits: the MCP fixture is a minimal echo server, not a real
third-party MCP server; the HTTP stub implements plain-JSON responses
(SSE response parsing is implemented but only exercised by code path,
not by a stub). Everything remains verified with scripted/mock
providers — criteria 2, 3, 7 are still NOT RUN, unchanged.

## Addendum — v1.6 pro surface (2026-12-02)

Verified by 20 new tests (`tests/phase4.test.ts`,
`tests/desktop-phase4.test.tsx`):

- **Auto-checkpoints + Undo**: creation with the label
  `auto/<sessionId>/<turn>` and NO approval handler involved (the
  app's own safety net — see SECURITY.md for the distinction from the
  agent-initiated tool); pruning to the newest 20 per workspace with
  the pruned snapshots deleted from disk; restore round-trips in both
  git and backup workspaces (edits reverted, post-checkpoint files
  deleted, deleted files restored, HEAD/branch untouched, a `.env`
  created after the checkpoint surviving a restore); a DesktopCore
  integration test proving a Build-mode run takes its checkpoint
  BEFORE the provider is called, Undo consumes the checkpoint,
  refuses with `NOT_FOUND` when none exists, and appends + persists
  the conversation note.
- **Session tabs (renderer)**: new tab starts with an empty
  conversation, switching back restores the first tab's cached
  conversation; Undo shows its confirmation card before any restore
  call; the tab menu exports Markdown + JSON through the bridge.
  Concurrent-run UX: **refused, not queued** — one run per workspace,
  tab switching/closing disabled mid-run (rationale in README).
- **Worktrees**: against a fixture git repo — sibling
  `<name>-wt-<branch>` folder on branch `forge/<slug>`, contents
  present, recorded in recents; non-git refusal is a typed
  `WORKSPACE_ERROR`; a pre-existing `forge/<slug>` branch surfaces
  git's own error as `GIT_ERROR`.
- **Export**: Markdown carries the conversation + the tool-summary
  table (exact call/ok/failed counts from the audit trail); JSON
  parses to the documented shape (`exportVersion: 1`); unknown
  sessions and bad formats are typed errors.
- **Notifications**: the pure trigger rule (enabled AND unfocused)
  and the gate with a mocked Notification (suppressed while focused,
  shown while unfocused, click focuses the window); the core fires
  the sink for approvals and run completions, and the
  `ui.notifications` toggle suppresses it.
- **VS Code**: with `code` removed from PATH, `openInVsCode` returns
  the honest "not found on PATH" error.

Honest limits: notifications are verified with mocks only (no real
OS notification was displayed headlessly); the VS Code success path
(spawning a real `code`) is not exercised on this machine; tab state
is per-workspace in the renderer with the core's stored messages as
the backing store — two tabs of the same workspace share the core's
single run slot by design. Criteria 2, 3, 7 remain NOT RUN,
unchanged.
