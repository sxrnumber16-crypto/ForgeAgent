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
