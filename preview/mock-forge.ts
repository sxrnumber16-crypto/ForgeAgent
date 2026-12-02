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
 */
import type {
  AgentDonePush,
  AgentEventPush,
  ApprovalRequestPush,
  ForgeApi,
  IpcAuditEvent,
  IpcDirEntry,
  IpcResult,
  IpcSessionInfo,
  IpcSkillInfo,
  SessionDetail,
  SettingsView,
} from "../src/desktop/shared/ipc-types";

const ok = <T,>(data: T): IpcResult<T> => ({ ok: true, data });
const err = (code: string, message: string): IpcResult<never> => ({
  ok: false,
  error: { code, message },
});

const ROOT = "C:\\Users\\salman\\projects\\demo-project";
const workspace = { root: ROOT, name: "demo-project" };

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
  },
  {
    id: "sess-2",
    createdAt: "2026-12-01T21:40:00.000Z",
    workspaceRoot: "C:\\Users\\salman\\projects\\api-server",
    title: "Fix the failing production build",
  },
  {
    id: "sess-3",
    createdAt: "2026-11-30T15:20:00.000Z",
    workspaceRoot: "C:\\Users\\salman\\projects\\notes-app",
    title: "Export notes to Markdown",
  },
];

const eventCbs = new Set<(p: AgentEventPush) => void>();
const doneCbs = new Set<(p: AgentDonePush) => void>();
const approvalCbs = new Set<(r: ApprovalRequestPush) => void>();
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
  at(4700, () =>
    emitEvent({
      type: "tool_call",
      name: "run_command",
      detail: JSON.stringify({ command: "npm install left-pad" }),
    }),
  );
  // …but an install always asks.
  at(5300, () => emitApproval(INSTALL_APPROVAL));
}

let checkpointResolver: ((r: IpcResult<never>) => void) | null = null;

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
  runAgent: async () => {
    startScript();
    return ok({ runId: "preview-run" });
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
        : MODEL_IDS,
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
  appInfo: async () =>
    ok({
      version: "1.2.0",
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
  listSessions: async () => ok(sessions),
  getSession: async (id: string) => {
    const session = sessions.find((s) => s.id === id);
    if (!session) return err("NOT_FOUND", "no such session");
    const detail: SessionDetail = {
      session,
      events: auditEvents.filter((e) => e.sessionId === id),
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
