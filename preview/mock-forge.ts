/**
 * Preview-only stub of the window.forge bridge (dev harness, NOT part of
 * the packaged app). It feeds the real renderer canned data so the UI can
 * be screenshotted outside Electron: the Home screen (4 recent projects,
 * 3 recent sessions), a demo workspace with a nested file tree and git
 * changes, a connected local model, two saved provider profiles with
 * scanned model lists (v1.2 shape), the 10 bundled skills, stored
 * sessions/audit events, and — unless ?live=0 is in the URL — a scripted
 * agent run demonstrating the v1.2 smart approval policy: the proposed
 * edit applies WITHOUT an approval card (auto, inside the workspace),
 * then an `npm install` command DOES raise an approval; the run finishes
 * once that is answered.
 *
 * Query params: ?theme=light|dark (default dark), ?live=0 (no scripted
 * run), ?view=workspace|settings + ?page=providers|models|skills|safety
 * (driven by preview-main.ts for screenshots).
 *
 * v1.4 states: the default scripted run also fires the automatic
 * post-edit project_diagnostics events (clean) so the Activity panel
 * and the Diagnostics line show them; ?state=plan drives a Plan-mode
 * run (read-only events, a written plan, and the "Build this plan"
 * button); ?state=resume clicks a Home session's Resume button and
 * lands in the workspace with the stored conversation restored.
 *
 * v1.5 states: the default scripted run also fires the formatter
 * events ("Formatted src/components/SettingsPage.tsx") and a task
 * (subagent) tool result whose steps render nested/collapsed in
 * Activity; the settings carry two MCP servers (one ready + trusted,
 * one failed with a Restart action) for ?view=settings&page=mcp, a
 * Commands page (?page=commands) listing built-in + custom slash
 * commands, and the formatters.auto toggle on the General page.
 * ?state=slash types "/rev" into the composer so the slash-command
 * popup is visible.
 *
 * v1.6 states: the workspace view always shows the session tab strip
 * (Session 1 + New tab), the Undo last turn button (enabled — the mock
 * reports an auto-checkpoint), the Worktree and Open in VS Code
 * actions; ?state=tabs clicks "New tab" so two session tabs are open;
 * ?state=undo clicks Undo so the destructive-restore confirmation
 * card is visible. History rows carry Export .md / Export .json.
 *
 * v1.7 states: the Providers page carries the real built-in provider
 * catalog (listPresets serves src/providers/catalog.ts verbatim) and a
 * third profile created from the OpenAI preset with a saved API key
 * (hasApiKey — the mock never holds a key value), so the picker, the
 * prefilled add form, and the masked key state all screenshot as-is.
 */
import type {
  AgentDonePush,
  AgentEventPush,
  ApprovalRequestPush,
  ForgeApi,
  QuestionRequestPush,
  IpcAuditEvent,
  IpcDirEntry,
  IpcResult,
  IpcSessionInfo,
  IpcSkillInfo,
  SessionDetail,
  SettingsView,
} from "../src/desktop/shared/ipc-types";
import { PROVIDER_PRESETS } from "../src/providers/catalog";

const ok = <T,>(data: T): IpcResult<T> => ({ ok: true, data });
const err = (code: string, message: string): IpcResult<never> => ({
  ok: false,
  error: { code, message },
});

const ROOT = "C:\\Users\\salman\\projects\\demo-project";
const workspace = {
  root: ROOT,
  name: "demo-project",
  sessionId: "sess-1",
  instructions: [
    { path: `${ROOT}\\AGENTS.md`, name: "AGENTS.md", source: "workspace" as const, chars: 812 },
    {
      path: "C:\\Users\\salman\\.forgeagent\\AGENTS.md",
      name: "AGENTS.md",
      source: "global" as const,
      chars: 240,
    },
  ],
  instructionsTruncated: false,
};

const params = new URLSearchParams(window.location.search);
const settings: SettingsView = {
  baseUrl: "http://127.0.0.1:1234/v1",
  model: "qwen2.5-coder-32b",
  isLocal: true,
  apiKeySet: false,
  sessionApiKeySet: false,
  theme: params.get("theme") === "light" ? "light" : "dark",
  effort: "auto",
  strictApprovals: false,
  contextWindow: 32768,
  formattersAuto: true,
  notificationsEnabled: true,
  mcpServers: [
    {
      name: "echo",
      transport: "stdio" as const,
      command: "node",
      args: ["tools/mcp-echo-server.mjs"],
      env: { ECHO_PREFIX: "forge" },
      trusted: true,
    },
    {
      name: "broken-db",
      transport: "http" as const,
      url: "http://127.0.0.1:8931/mcp",
      trusted: false,
    },
  ],
  profiles: [
    {
      id: "p1",
      name: "LM Studio (local)",
      baseUrl: "http://127.0.0.1:1234/v1",
      models: [
        { id: "qwen2.5-coder-32b", enabled: true },
        { id: "qwen2.5-coder-14b", enabled: true },
        { id: "deepseek-coder-v2-lite", enabled: false },
      ],
      scannedAt: "2026-12-02T09:58:00.000Z",
      contextWindow: 128000,
    },
    {
      id: "p2",
      name: "Ollama",
      baseUrl: "http://127.0.0.1:11434/v1",
      models: [
        { id: "llama-3.1-8b", enabled: true },
        { id: "phi-4-14b", enabled: true },
      ],
      scannedAt: "2026-12-01T21:35:00.000Z",
      contextWindow: 65536,
    },
    {
      id: "p3",
      name: "OpenAI",
      baseUrl: "https://api.openai.com/v1",
      presetId: "openai",
      hasApiKey: true,
      models: [
        { id: "gpt-5.1", enabled: true },
        { id: "gpt-5.1-mini", enabled: true },
        { id: "gpt-4.1", enabled: true },
        { id: "o3", enabled: false },
      ],
      scannedAt: "2026-12-03T08:12:00.000Z",
      contextWindow: 400000,
    },
  ],
  activeProfileId: "p1",
};

const SKILL_DEFS: Array<{ name: string; description: string }> = [
  { name: "web-app-architecture", description: "Structuring a web app: layers, modules, state, data flow" },
  { name: "react-and-frontend-craft", description: "Building React UIs: components, hooks, state, accessibility" },
  { name: "rest-api-design", description: "Designing REST APIs: resources, status codes, errors, versioning" },
  { name: "responsive-css-layout", description: "Responsive CSS layout: flexbox, grid, breakpoints, fluid type" },
  { name: "android-kotlin-compose", description: "Android apps with Kotlin and Jetpack Compose" },
  { name: "debugging-methodically", description: "Systematic debugging: reproduce, isolate, hypothesise, verify" },
  { name: "testing-and-qa", description: "Testing strategy and QA checklists for features and releases" },
  { name: "git-workflow-and-commits", description: "Git workflow: branches, atomic commits, history hygiene" },
  { name: "code-review-checklist", description: "Reviewing code: correctness, security, readability, tests" },
  { name: "performance-optimization", description: "Finding and fixing performance bottlenecks in apps and web" },
];
const disabledSkills = new Set<string>(["performance-optimization"]);

const RECENTS = [
  { root: ROOT, name: "demo-project", lastOpenedAt: "2026-12-02T10:04:00.000Z" },
  {
    root: "C:\\Users\\salman\\projects\\api-server",
    name: "api-server",
    lastOpenedAt: "2026-12-01T21:38:00.000Z",
  },
  {
    root: "C:\\Users\\salman\\projects\\notes-app",
    name: "notes-app",
    lastOpenedAt: "2026-11-30T15:12:00.000Z",
  },
  {
    root: "C:\\Users\\salman\\projects\\landing-page",
    name: "landing-page",
    lastOpenedAt: "2026-11-28T09:45:00.000Z",
  },
];

const MODEL_IDS = [
  "qwen2.5-coder-32b",
  "qwen2.5-coder-14b",
  "llama-3.1-8b",
  "deepseek-coder-v2-lite",
  "phi-4-14b",
];

const FILES: Record<string, IpcDirEntry[]> = {
  "": [
    { name: "src", path: "src", type: "dir" },
    { name: "tests", path: "tests", type: "dir" },
    { name: "package.json", path: "package.json", type: "file", size: 412 },
    { name: "README.md", path: "README.md", type: "file", size: 1208 },
    { name: "tsconfig.json", path: "tsconfig.json", type: "file", size: 386 },
    { name: "vite.config.ts", path: "vite.config.ts", type: "file", size: 512 },
  ],
  src: [
    { name: "components", path: "src/components", type: "dir" },
    { name: "App.tsx", path: "src/App.tsx", type: "file", size: 4812 },
    { name: "main.ts", path: "src/main.ts", type: "file", size: 932 },
    { name: "styles.css", path: "src/styles.css", type: "file", size: 6105 },
    { name: "utils.ts", path: "src/utils.ts", type: "file", size: 2340 },
  ],
  "src/components": [
    { name: "Button.tsx", path: "src/components/Button.tsx", type: "file", size: 1540 },
    { name: "Modal.tsx", path: "src/components/Modal.tsx", type: "file", size: 2977 },
    { name: "SettingsPage.tsx", path: "src/components/SettingsPage.tsx", type: "file", size: 3388 },
  ],
  tests: [
    { name: "app.test.ts", path: "tests/app.test.ts", type: "file", size: 1764 },
    { name: "setup.ts", path: "tests/setup.ts", type: "file", size: 210 },
  ],
};

const SAMPLE_FILE = `import { useState } from "react";

export function SettingsPage() {
  const [dark, setDark] = useState(false);
  return (
    <section className={dark ? "page dark" : "page"}>
      <h2>Settings</h2>
      <p>Theme and provider options live here.</p>
    </section>
  );
}
`;

const EDIT_DIFF = [
  "--- a/src/components/SettingsPage.tsx",
  "+++ b/src/components/SettingsPage.tsx",
  "@@ -1,9 +1,12 @@",
  ' import { useState } from "react";',
  " ",
  " export function SettingsPage() {",
  '-  const [dark, setDark] = useState(false);',
  '+  const [dark, setDark] = useState(() => localStorage.getItem("theme") === "dark");',
  "+  const toggle = () => {",
  '+    setDark((d) => !d);',
  '+    localStorage.setItem("theme", dark ? "light" : "dark");',
  "+  };",
  "   return (",
  '     <section className={dark ? "page dark" : "page"}>',
  "       <h2>Settings</h2>",
].join("\n");

const GIT_DIFF = [
  "diff --git a/src/utils.ts b/src/utils.ts",
  "index 3f2a1c9..8b7d2e4 100644",
  "--- a/src/utils.ts",
  "+++ b/src/utils.ts",
  "@@ -10,6 +10,7 @@ export function cx(...parts: string[]) {",
  " export function cx(...parts: string[]) {",
  "   return parts.filter(Boolean).join(\" \");",
  " }",
  "+",
  "+export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));",
].join("\n");

let auditEvents: IpcAuditEvent[] = [
  {
    id: 1042,
    sessionId: "sess-1",
    ts: "2026-12-02 10:02:11",
    kind: "tool_call",
    tool: "run_command",
    summary: "Auto-approved command (smart policy): npm test",
    ok: true,
    detail: null,
  },
  {
    id: 1041,
    sessionId: "sess-1",
    ts: "2026-12-02 10:01:47",
    kind: "approval",
    tool: "apply_file_edit",
    summary: "Auto-approved edit to src/components/SettingsPage.tsx (smart policy)",
    ok: true,
    detail: null,
  },
  {
    id: 1037,
    sessionId: "sess-1",
    ts: "2026-12-02 09:58:03",
    kind: "tool_call",
    tool: "search_files",
    summary: "search_files: 0 matches for \"deprecatedApi\"",
    ok: false,
    detail: null,
  },
  {
    id: 1030,
    sessionId: "sess-1",
    ts: "2026-12-02 09:14:22",
    kind: "session",
    tool: "",
    summary: "Session started in demo-project",
    ok: true,
    detail: null,
  },
];

let sessions: IpcSessionInfo[] = [
  {
    id: "sess-1",
    createdAt: "2026-12-02T09:14:00.000Z",
    workspaceRoot: ROOT,
    title: "Add a dark-mode toggle to the settings page",
    hasMessages: true,
  },
  {
    id: "sess-2",
    createdAt: "2026-12-01T21:40:00.000Z",
    workspaceRoot: "C:\\Users\\salman\\projects\\api-server",
    title: "Fix the failing production build",
    hasMessages: true,
  },
  {
    id: "sess-3",
    createdAt: "2026-11-30T15:20:00.000Z",
    workspaceRoot: "C:\\Users\\salman\\projects\\notes-app",
    title: "Export notes to Markdown",
    // Pre-v1.4 session: no stored conversation — Resume is audit-only.
    hasMessages: false,
  },
];

const eventCbs = new Set<(p: AgentEventPush) => void>();
const doneCbs = new Set<(p: AgentDonePush) => void>();
const approvalCbs = new Set<(r: ApprovalRequestPush) => void>();
const questionCbs = new Set<(r: QuestionRequestPush) => void>();
const emitQuestion = (req: QuestionRequestPush) => {
  for (const cb of questionCbs) cb(req);
};

const PLAN_ITEMS = [
  { text: "Inspect the settings page", status: "done" },
  { text: "Add the dark-mode toggle", status: "in_progress" },
  { text: "Install left-pad and run tests", status: "pending" },
];

const ASK_QUESTION: QuestionRequestPush = {
  questionId: "q-theme-storage",
  question: "Where should the theme preference live?",
  options: ["localStorage", "Settings file", "System theme only"],
  allowFreeText: true,
};
const emitEvent = (event: AgentEventPush["event"]) => {
  for (const cb of eventCbs) cb({ runId: "preview-run", event });
};
const emitDone = () => {
  const push: AgentDonePush = {
    runId: "preview-run",
    result: {
      finalText: "Done.",
      iterations: 4,
      stopReason: "final",
      toolCalls: [
        { name: "list_files", ok: true },
        { name: "read_file", ok: true },
        { name: "propose_file_edit", ok: true },
        { name: "apply_file_edit", ok: true },
        { name: "run_command", ok: true },
      ],
      checks: { status: "passed", attempts: 1, lastCommand: "npm test", lastExitCode: 0 },
      mode: "build" as const,
      diagnostics: {
        detected: true,
        label: "npm run typecheck",
        status: "clean" as const,
        errorCount: 0,
        exitCode: 0,
        checkedAt: "2026-12-02T10:06:00.000Z",
      },
      context: {
        estimatedTokens: 24100,
        contextWindow: 32768,
        percent: 73.6,
        compacted: false,
        compactionFailed: false,
        providerTokens: 24100,
      },
    },
  };
  for (const cb of doneCbs) cb(push);
};
const emitApproval = (req: ApprovalRequestPush) => {
  for (const cb of approvalCbs) cb(req);
};

const INSTALL_APPROVAL: ApprovalRequestPush = {
  approvalId: "appr-install",
  tool: "run_command",
  summary: "Run command: npm install left-pad",
  detail: [
    "Command: npm install left-pad",
    "Working directory: (workspace root)",
    "Risk: elevated",
    "Timeout: 120000 ms",
    "Reason: Installs or adds packages (npm install)",
    "Policy: installs always ask for approval (smart approval policy).",
    "Reason given by the agent: Add the left-pad dependency the new code imports.",
  ].join("\n"),
};

let scriptStarted = false;
function startScript() {
  if (scriptStarted) return;
  scriptStarted = true;
  const at = (ms: number, fn: () => void) => window.setTimeout(fn, ms);
  at(500, () =>
    emitEvent({ type: "tool_call", name: "list_files", detail: JSON.stringify({ path: "" }) }),
  );
  at(1000, () =>
    emitEvent({
      type: "tool_result",
      name: "list_files",
      ok: true,
      detail: JSON.stringify({ data: { path: "", count: 6 } }),
    }),
  );
  at(1500, () =>
    emitEvent({
      type: "tool_call",
      name: "read_file",
      detail: JSON.stringify({ path: "src/components/SettingsPage.tsx" }),
    }),
  );
  at(2000, () =>
    emitEvent({
      type: "tool_result",
      name: "read_file",
      ok: true,
      detail: JSON.stringify({ data: { path: "src/components/SettingsPage.tsx", bytes: 3388 } }),
    }),
  );
  at(2500, () =>
    emitEvent({
      type: "tool_call",
      name: "propose_file_edit",
      detail: JSON.stringify({ path: "src/components/SettingsPage.tsx" }),
    }),
  );
  at(3000, () =>
    emitEvent({
      type: "tool_result",
      name: "propose_file_edit",
      ok: true,
      detail: JSON.stringify({
        data: { path: "src/components/SettingsPage.tsx", diff: EDIT_DIFF },
      }),
    }),
  );
  // Smart policy demo: the in-workspace edit applies with NO approval
  // card (the diff above is the review record)…
  at(3500, () =>
    emitEvent({
      type: "tool_call",
      name: "apply_file_edit",
      detail: JSON.stringify({ proposalId: "prop-1" }),
    }),
  );
  at(4100, () =>
    emitEvent({
      type: "tool_result",
      name: "apply_file_edit",
      ok: true,
      detail: JSON.stringify({
        data: { path: "src/components/SettingsPage.tsx", applied: true, approval: "auto" },
      }),
    }),
  );
  // v1.4: after the applied edit, the automatic project_diagnostics run
  // fires (through the real command machinery in the packaged app).
  at(4300, () =>
    emitEvent({
      type: "tool_call",
      name: "project_diagnostics",
      detail: JSON.stringify({ automatic: true, after: "apply_file_edit" }),
    }),
  );
  at(4700, () =>
    emitEvent({
      type: "tool_result",
      name: "project_diagnostics",
      ok: true,
      detail: JSON.stringify({
        data: {
          detected: true,
          label: "npm run typecheck",
          status: "clean",
          errorCount: 0,
          exitCode: 0,
          checkedAt: "2026-12-02T10:06:00.000Z",
        },
      }),
    }),
  );
  // v1.5: the post-edit formatter runs on just the edited file and is
  // noted in Activity ("Formatted <file>").
  at(4900, () =>
    emitEvent({
      type: "tool_call",
      name: "formatter",
      detail: JSON.stringify({
        automatic: true,
        after: "apply_file_edit",
        file: "src/components/SettingsPage.tsx",
      }),
    }),
  );
  at(5150, () =>
    emitEvent({
      type: "tool_result",
      name: "formatter",
      ok: true,
      detail: JSON.stringify({
        data: { status: "formatted", file: "src/components/SettingsPage.tsx" },
      }),
    }),
  );
  // v1.5: a subagent (task tool) run — its steps nest under the task
  // row in Activity, collapsed, with the child's summary as the detail.
  at(5400, () =>
    emitEvent({
      type: "tool_call",
      name: "task",
      detail: JSON.stringify({ prompt: "Check whether any other file reads the theme directly" }),
    }),
  );
  at(5900, () =>
    emitEvent({
      type: "tool_result",
      name: "task",
      ok: true,
      detail: JSON.stringify({
        data: {
          childSessionId: "sess-child-9f2c41aa",
          summary:
            "Subagent: only src/App.tsx reads the theme (via the settings route prop) — no other file touches localStorage for it.",
          stopReason: "final",
          steps: [
            { type: "tool_call", name: "search_files" },
            { type: "tool_result", name: "search_files", ok: true },
            { type: "tool_call", name: "read_file" },
            { type: "tool_result", name: "read_file", ok: true },
          ],
          toolCalls: [
            { name: "search_files", ok: true },
            { name: "read_file", ok: true },
          ],
        },
      }),
    }),
  );
  // v1.3: the agent keeps a visible plan (update_plan checklist card).
  at(6200, () =>
    emitEvent({
      type: "tool_call",
      name: "update_plan",
      detail: JSON.stringify({ items: PLAN_ITEMS }),
    }),
  );
  at(6450, () =>
    emitEvent({
      type: "tool_result",
      name: "update_plan",
      ok: true,
      detail: JSON.stringify({ data: { items: PLAN_ITEMS } }),
    }),
  );
  at(6700, () =>
    emitEvent({
      type: "tool_call",
      name: "run_command",
      detail: JSON.stringify({ command: "npm install left-pad" }),
    }),
  );
  // …but an install always asks. With ?state=ask the run instead pauses
  // on an ask_user question card (v1.3) for the screenshot.
  at(7300, () => {
    if (params.get("state") === "ask") emitQuestion(ASK_QUESTION);
    else emitApproval(INSTALL_APPROVAL);
  });
}

const PLAN_TEXT = [
  "Plan — persist the theme preference:",
  "1. src/components/SettingsPage.tsx: read the initial theme from localStorage and write it back on toggle.",
  "2. src/App.tsx: pass the stored theme into the settings route so the first paint matches.",
  "3. Run project_diagnostics (npm run typecheck) and the test suite; fix anything that fails.",
].join("\n");

let planScriptStarted = false;
function startPlanScript() {
  if (planScriptStarted) return;
  planScriptStarted = true;
  const at = (ms: number, fn: () => void) => window.setTimeout(fn, ms);
  at(400, () =>
    emitEvent({
      type: "tool_call",
      name: "read_file",
      detail: JSON.stringify({ path: "src/components/SettingsPage.tsx" }),
    }),
  );
  at(900, () =>
    emitEvent({
      type: "tool_result",
      name: "read_file",
      ok: true,
      detail: JSON.stringify({ data: { path: "src/components/SettingsPage.tsx", bytes: 3388 } }),
    }),
  );
  at(1400, () =>
    emitEvent({ type: "tool_call", name: "project_diagnostics", detail: JSON.stringify({}) }),
  );
  at(1900, () =>
    emitEvent({
      type: "tool_result",
      name: "project_diagnostics",
      ok: true,
      detail: JSON.stringify({
        data: {
          detected: true,
          label: "npm run typecheck",
          status: "clean",
          errorCount: 0,
          exitCode: 0,
          checkedAt: "2026-12-02T10:06:00.000Z",
        },
      }),
    }),
  );
  at(2400, () => {
    emitEvent({ type: "final", message: PLAN_TEXT });
    const push: AgentDonePush = {
      runId: "preview-run",
      result: {
        finalText: PLAN_TEXT,
        iterations: 2,
        stopReason: "final",
        toolCalls: [
          { name: "read_file", ok: true },
          { name: "project_diagnostics", ok: true },
        ],
        checks: { status: "passed", attempts: 1, lastCommand: "npm run typecheck", lastExitCode: 0 },
        mode: "plan",
        diagnostics: {
          detected: true,
          label: "npm run typecheck",
          status: "clean",
          errorCount: 0,
          exitCode: 0,
          checkedAt: "2026-12-02T10:06:00.000Z",
        },
        context: {
          estimatedTokens: 8200,
          contextWindow: 32768,
          percent: 25,
          compacted: false,
          compactionFailed: false,
        },
      },
    };
    for (const cb of doneCbs) cb(push);
  });
}

let checkpointResolver: ((r: IpcResult<never>) => void) | null = null;
let mockSessionCounter = 1;

let scriptTimer: number | null = null;
function scheduleScript() {
  if (params.get("live") === "0" || scriptTimer !== null) return;
  scriptTimer = window.setTimeout(startScript, 1100);
}

const mockForge: ForgeApi = {
  pickWorkspace: async () => {
    scheduleScript();
    return ok(workspace);
  },
  openWorkspace: async () => ok(workspace),
  openWorkspacePath: async (path: string) => {
    scheduleScript();
    if (path === ROOT) return ok(workspace);
    const name = path.split(/[\\/]+/).filter(Boolean).pop() ?? path;
    return ok({ root: path, name });
  },
  listRecents: async () => ok(RECENTS),
  workspaceInfo: async () => ok(null),
  listFiles: async (relPath: string) =>
    ok({ path: relPath, entries: FILES[relPath] ?? [] }),
  readFile: async (relPath: string) => {
    const entry = Object.values(FILES)
      .flat()
      .find((e) => e.path === relPath);
    return ok({
      path: relPath,
      content: SAMPLE_FILE,
      bytes: entry?.size ?? SAMPLE_FILE.length,
      truncated: false,
    });
  },
  gitStatus: async () =>
    ok({
      isRepo: true,
      branch: "main",
      clean: false,
      entries: [
        { status: "M", path: "src/utils.ts" },
        { status: "M", path: "src/components/Modal.tsx" },
      ],
    }),
  gitDiff: async (path?: string) =>
    ok({
      isRepo: true,
      diff: path === undefined || path === "src/utils.ts" ? GIT_DIFF : "",
      truncated: false,
    }),
  runAgent: async (_task: string, _effort?: unknown, _attachments?: unknown, mode?: string) => {
    // A Plan-mode run gets the read-only script (plan + Build button).
    if (mode === "plan") startPlanScript();
    else startScript();
    return ok({ runId: "preview-run" });
  },
  setMode: async (mode: string) => ok({ mode: mode as "plan" | "build" }),
  resumeSession: async (id: string) => {
    const session = sessions.find((s) => s.id === id);
    if (!session) return err("NOT_FOUND", `No stored session with id ${id}.`);
    const has = session.hasMessages === true;
    return ok({
      session: { ...session, hasMessages: has },
      workspace,
      hasMessages: has,
      messages: has
        ? [
            { role: "user" as const, content: session.title ?? "Earlier task" },
            {
              role: "assistant" as const,
              content: "Done — the change is applied and the checks pass. Anything else?",
            },
          ]
        : [],
      mode: "build" as const,
    });
  },
  cancelAgent: async () => ok({ cancelled: true }),
  respondApproval: async (approvalId: string, approved: boolean) => {
    if (approvalId === "appr-checkpoint") {
      checkpointResolver?.(
        approved
          ? (ok({
              id: "ckpt-1",
              kind: "git" as const,
              ref: "refs/forgeagent/checkpoints/preview-1",
              fileCount: 14,
            }) as IpcResult<never>)
          : err("APPROVAL_DENIED", "The checkpoint was not approved."),
      );
      checkpointResolver = null;
      return ok({ accepted: true });
    }
    if (approvalId === "appr-install") {
      window.setTimeout(() => {
        if (approved) {
          emitEvent({
            type: "tool_result",
            name: "run_command",
            ok: true,
            detail: JSON.stringify({
              data: {
                exitCode: 0,
                stdout: "added 1 package in 0.8s",
                stderr: "",
                timedOut: false,
                approval: "user",
              },
            }),
          });
          window.setTimeout(() => {
            emitEvent({
              type: "final",
              message:
                "The dark-mode toggle is in — the edit applied directly under the smart approval policy (no approval card), and left-pad was installed after your approval. Tests pass (12/12).",
            });
            emitDone();
          }, 500);
        } else {
          emitEvent({
            type: "tool_result",
            name: "run_command",
            ok: false,
            detail: JSON.stringify({
              error: {
                code: "APPROVAL_DENIED",
                message: "The user did not approve running: npm install left-pad",
              },
            }),
          });
          window.setTimeout(() => {
            emitEvent({
              type: "final",
              message:
                "Understood — the package was not installed. The settings-page edit itself is already applied (in-workspace edits do not ask).",
            });
            emitDone();
          }, 500);
        }
      }, 350);
      return ok({ accepted: true });
    }
    return ok({ accepted: true });
  },
  testProvider: async () =>
    ok({
      ok: true,
      providerId: "openai-compatible",
      isLocal: true,
      baseUrl: settings.baseUrl,
      model: settings.model,
      models: ["qwen2.5-coder-32b", "llama-3.1-8b"],
      toolCalling: "unknown" as const,
      warnings: [],
      latencyMs: 38,
    }),
  listModels: async () =>
    ok({ models: MODEL_IDS, baseUrl: settings.baseUrl, isLocal: settings.isLocal }),
  scanProfile: async (baseUrl: string) =>
    ok({
      baseUrl,
      isLocal: /^(https?:\/\/)?(127\.|localhost|\[::1\])/.test(baseUrl),
      models: baseUrl.includes("11434")
        ? ["llama-3.1-8b", "phi-4-14b", "qwen2.5-coder-7b"]
        : baseUrl.includes("api.openai.com")
          ? ["gpt-5.1", "gpt-5.1-mini", "gpt-4.1", "o3"]
          : MODEL_IDS,
    }),
  listPresets: async () => ok(PROVIDER_PRESETS.map((p) => ({ ...p }))),
  setProfileApiKey: async (profileId: string, apiKey: string | null) => {
    const profile = settings.profiles.find((p) => p.id === profileId);
    if (!profile) return err("INVALID_INPUT", `Unknown provider profile id: ${profileId}`);
    // The mock tracks only the masked state — never a key value.
    profile.hasApiKey = apiKey !== null && apiKey.trim() !== "";
    return ok({ profileId, apiKeySet: profile.hasApiKey });
  },
  listCommands: async () =>
    ok([
      {
        name: "compact",
        description: "Compact the session context now",
        source: "builtin" as const,
        action: "compact" as const,
      },
      {
        name: "checkpoint",
        description: "Create a checkpoint of the workspace",
        source: "builtin" as const,
        action: "checkpoint" as const,
      },
      {
        name: "plan",
        description: "Switch the composer to Plan mode",
        source: "builtin" as const,
        action: "plan" as const,
      },
      {
        name: "build",
        description: "Switch the composer to Build mode",
        source: "builtin" as const,
        action: "build" as const,
      },
      {
        name: "review",
        description: "Review the current diff like a senior engineer",
        source: "workspace" as const,
        body: "Review this code like a senior engineer: $ARGUMENTS\nCall out correctness risks first, then style.",
      },
      {
        name: "deploy",
        description: "Deploy the current build",
        source: "global" as const,
        body: "Deploy $ARGUMENTS using the project's documented release steps.",
      },
    ]),
  mcpStatus: async () =>
    ok([
      {
        name: "echo",
        state: "ready" as const,
        trusted: true,
        transport: "stdio" as const,
        tools: [
          { name: "echo", description: "Echoes the given text back." },
          { name: "fail", description: "Always returns an error result." },
        ],
      },
      {
        name: "broken-db",
        state: "failed" as const,
        trusted: false,
        transport: "http" as const,
        tools: [],
        error: 'MCP server "broken-db" HTTP request failed: fetch failed (ECONNREFUSED 127.0.0.1:8931)',
      },
    ]),
  restartMcpServer: async (name: string) =>
    name === "broken-db"
      ? ok({
          name,
          state: "failed" as const,
          trusted: false,
          transport: "http" as const,
          tools: [],
          error: 'MCP server "broken-db" HTTP request failed: fetch failed (ECONNREFUSED 127.0.0.1:8931)',
        })
      : ok({
          name,
          state: "ready" as const,
          trusted: true,
          transport: "stdio" as const,
          tools: [
            { name: "echo", description: "Echoes the given text back." },
            { name: "fail", description: "Always returns an error result." },
          ],
        }),
  listSkills: async () =>
    ok(
      SKILL_DEFS.map(
        (s): IpcSkillInfo => ({
          name: s.name,
          description: s.description,
          enabled: !disabledSkills.has(s.name),
          body: `# ${s.name}\n\n(Preview placeholder body — the packaged app shows the real bundled skill text here.)\n\n1. Work in small, verifiable steps.\n2. Keep changes inside the open workspace.\n3. Run the project's checks before declaring done.`,
        }),
      ),
    ),
  listAllFiles: async () =>
    ok({
      files: [
        "AGENTS.md",
        "package.json",
        "README.md",
        "src/App.tsx",
        "src/main.ts",
        "src/styles.css",
        "src/utils.ts",
        "src/components/Button.tsx",
        "src/components/Modal.tsx",
        "src/components/SettingsPage.tsx",
        "tests/app.test.ts",
      ],
    }),
  compactNow: async () =>
    ok({
      compacted: true,
      compactionFailed: false,
      message: "Session compacted: older turns were replaced by a summary.",
      context: {
        estimatedTokens: 4200,
        contextWindow: 32768,
        percent: 12.8,
        compacted: true,
        compactionFailed: false,
      },
    }),
  respondQuestion: async (questionId: string, answer: string | null) => {
    if (questionId === "q-theme-storage") {
      window.setTimeout(() => {
        emitEvent({
          type: "tool_result",
          name: "ask_user",
          ok: answer !== null,
          detail: JSON.stringify(
            answer !== null
              ? { data: { answer } }
              : { error: { code: "ASK_CANCELLED", message: "The user cancelled the question." } },
          ),
        });
        window.setTimeout(() => {
          emitEvent({
            type: "final",
            message:
              answer !== null
                ? `Noted — the theme preference will live in ${answer}. The settings-page edit is applied and tests pass (12/12).`
                : "Run cancelled — the agent stopped rather than guessing where the theme preference should live.",
          });
          emitDone();
        }, 400);
      }, 300);
    }
    return ok({ accepted: true });
  },
  onQuestionRequest: (cb) => {
    questionCbs.add(cb);
    return () => questionCbs.delete(cb);
  },
  appInfo: async () =>
    ok({
      version: "1.7.0",
      dbPath: "C:\\Users\\salman\\.forgeagent\\forgeagent.sqlite",
      platform: "win32",
      skillsDir: "C:\\Program Files\\ForgeAgent\\resources\\skills",
    }),
  getSettings: async () => ok({ ...settings }),
  setSettings: async (patch) => {
    if (patch["provider.baseUrl"]) {
      settings.baseUrl = patch["provider.baseUrl"];
      settings.isLocal = /^(https?:\/\/)?(127\.|localhost|\[::1\])/.test(settings.baseUrl);
    }
    if (patch["provider.model"]) settings.model = patch["provider.model"];
    if (patch["ui.theme"]) settings.theme = patch["ui.theme"];
    if (patch["ui.effort"]) settings.effort = patch["ui.effort"];
    if (patch["safety.strictApprovals"]) {
      settings.strictApprovals = patch["safety.strictApprovals"] === "true";
    }
    if (patch["mcp.servers"]) {
      try {
        settings.mcpServers = JSON.parse(patch["mcp.servers"]);
      } catch {
        return err("INVALID_INPUT", "mcp.servers must be a JSON array.");
      }
    }
    if (patch["formatters.auto"]) {
      settings.formattersAuto = patch["formatters.auto"] === "true";
    }
    if (patch["ui.notifications"]) {
      settings.notificationsEnabled = patch["ui.notifications"] === "true";
    }
    if (patch["skills.disabled"]) {
      try {
        const names = JSON.parse(patch["skills.disabled"]) as string[];
        disabledSkills.clear();
        for (const n of names) disabledSkills.add(n);
      } catch {
        return err("INVALID_INPUT", "skills.disabled must be a JSON array of skill names.");
      }
    }
    if (patch["provider.profiles"]) {
      try {
        settings.profiles = JSON.parse(patch["provider.profiles"]);
      } catch {
        return err("INVALID_INPUT", "provider.profiles must be a JSON array.");
      }
      // Mirror the core: if the live model is no longer enabled on the
      // active profile, fall back to its first enabled model.
      const active = settings.profiles.find((p) => p.id === settings.activeProfileId);
      if (active && !active.models.some((m) => m.enabled && m.id === settings.model)) {
        settings.model = active.models.find((m) => m.enabled)?.id ?? "";
      }
    }
    if (patch["provider.activeProfileId"] !== undefined) {
      const id = patch["provider.activeProfileId"];
      settings.activeProfileId = id === "" ? null : id;
      const active = settings.profiles.find((p) => p.id === settings.activeProfileId);
      if (active) {
        settings.baseUrl = active.baseUrl;
        settings.model =
          patch["provider.model"] ??
          active.models.find((m) => m.enabled)?.id ??
          active.models[0]?.id ??
          "";
        settings.isLocal = /^(https?:\/\/)?(127\.|localhost|\[::1\])/.test(settings.baseUrl);
      }
    }
    return ok({ ...settings });
  },
  setSessionApiKey: async (apiKey) => {
    settings.sessionApiKeySet = apiKey !== null;
    settings.apiKeySet = apiKey !== null;
    return ok({ apiKeySet: settings.apiKeySet });
  },
  // v1.6: session tabs, undo, worktrees, VS Code, export.
  newSession: async () => ok({ sessionId: `sess-new-${++mockSessionCounter}` }),
  undoState: async () =>
    ok({
      available: true,
      checkpointId: "2026-12-02T10-05-00-000Z-ab12",
      label: "auto/sess-1/3",
      createdAt: "2026-12-02T10:05:00.000Z",
    }),
  undoLastTurn: async () =>
    ok({
      checkpointId: "2026-12-02T10-05-00-000Z-ab12",
      filesRestored: 4,
      note: "Undid the last turn: the workspace files were restored to the auto-checkpoint taken before that turn (auto/sess-1/3; 4 file(s) restored). Changes made during that turn are no longer in the files.",
    }),
  createWorktree: async (path?: string) => {
    const source = path ?? ROOT;
    const name = `${source.split(/[\\/]+/).filter(Boolean).pop() ?? "project"}-wt-main`;
    return ok({
      root: `${source}-wt-main`,
      name,
      branch: "forge/main",
      sourceRoot: source,
    });
  },
  openInVsCode: async () => ok({ launched: true }),
  exportSession: async (id: string, format: "markdown" | "json") =>
    ok({
      filename: `forgeagent-session-${id.slice(0, 8)}-2026-12-02.${format === "json" ? "json" : "md"}`,
      content:
        format === "json"
          ? JSON.stringify({ app: "ForgeAgent", exportVersion: 1, session: { id } }, null, 2)
          : `# ForgeAgent session ${id.slice(0, 8)}\n\n## Conversation\n\n### You\n\nAdd a dark-mode toggle to the settings page\n`,
      format,
    }),
  saveExportFile: async (defaultName: string) =>
    ok({ saved: true, path: `C:\\Users\\salman\\Downloads\\${defaultName}` }),
  listSessions: async () => ok(sessions),
  getSession: async (id: string) => {
    const session = sessions.find((s) => s.id === id);
    if (!session) return err("NOT_FOUND", "no such session");
    const detail: SessionDetail = {
      session,
      events: auditEvents.filter((e) => e.sessionId === id),
      hasMessages: session.hasMessages === true,
    };
    return ok(detail);
  },
  clearHistory: async () => {
    const counts = { sessions: sessions.length, auditEvents: auditEvents.length };
    sessions = [];
    auditEvents = [];
    return ok(counts);
  },
  listAudit: async () => ok(auditEvents),
  createCheckpoint: async () =>
    new Promise((resolve) => {
      checkpointResolver = resolve as (r: IpcResult<never>) => void;
      window.setTimeout(
        () =>
          emitApproval({
            approvalId: "appr-checkpoint",
            tool: "create_checkpoint",
            summary: "Create a checkpoint of the workspace before further changes",
            detail: "Kind: git ref\nFiles: 14\nLocation: refs/forgeagent/checkpoints/preview-1",
          }),
        150,
      );
    }),
  onAgentEvent: (cb) => {
    eventCbs.add(cb);
    return () => eventCbs.delete(cb);
  },
  onAgentDone: (cb) => {
    doneCbs.add(cb);
    return () => doneCbs.delete(cb);
  },
  onApprovalRequest: (cb) => {
    approvalCbs.add(cb);
    return () => approvalCbs.delete(cb);
  },
};

export function installMockForge(): void {
  (window as unknown as { forge: ForgeApi }).forge = mockForge;
  // The scripted run starts once a workspace is opened from Home (see
  // scheduleScript), so the Home screenshots stay clean; ?live=0 disables
  // it entirely.
}
