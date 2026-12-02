/**
 * The IPC contract between the Electron main process, the preload bridge,
 * and the React renderer (Milestone 4). This file is deliberately
 * SELF-CONTAINED: it declares the plain-data shapes that cross the IPC
 * boundary and imports nothing, so the renderer can typecheck against it
 * without pulling Node.js types or core internals into its program. The
 * shapes mirror the core types (agent events/results, git status, audit
 * events, sessions); `src/desktop/handlers.ts` assigns core results to
 * these types under the main-process tsconfig, so drift is a compile
 * error there, not a silent runtime mismatch.
 *
 * Every request/response channel resolves with an IpcResult envelope —
 * errors are typed `{ code, message }` values, never thrown across IPC.
 * Three server-push channels (agent events, agent completion, approval
 * requests) are declared at the bottom.
 */

export type IpcResult<T> =
  { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

/** Channel names — the single source of truth for main/preload/renderer. */
export const IPC = {
  workspacePick: "workspace:pick",
  workspaceOpen: "workspace:open",
  workspaceInfo: "workspace:info",
  filesList: "files:list",
  filesRead: "files:read",
  gitStatus: "git:status",
  gitDiff: "git:diff",
  agentRun: "agent:run",
  agentCancel: "agent:cancel",
  approvalRespond: "approval:respond",
  providerTest: "provider:test",
  settingsGet: "settings:get",
  settingsSet: "settings:set",
  providerSetSessionApiKey: "provider:setSessionApiKey",
  sessionsList: "sessions:list",
  sessionsGet: "sessions:get",
  historyClear: "history:clear",
  auditList: "audit:list",
  checkpointCreate: "checkpoint:create",
  // Server-push channels (main → renderer).
  agentEvent: "agent:event",
  agentDone: "agent:done",
  approvalRequest: "approval:request",
} as const;

export interface WorkspaceInfo {
  root: string;
  /** Last path segment of the root, for display. */
  name: string;
}

export interface IpcDirEntry {
  name: string;
  path: string;
  type: "file" | "dir";
  size?: number;
}

export interface FileListData {
  path: string;
  entries: IpcDirEntry[];
}

export interface FileReadData {
  path: string;
  content: string;
  bytes: number;
  truncated: boolean;
}

export interface IpcGitStatusEntry {
  status: string;
  path: string;
}

export interface IpcGitStatus {
  isRepo: boolean;
  branch?: string;
  clean: boolean;
  entries: IpcGitStatusEntry[];
}

export interface IpcGitDiff {
  isRepo: boolean;
  diff: string;
  truncated: boolean;
}

export interface IpcChecksSummary {
  status: "passed" | "failed" | "not_run";
  attempts: number;
  lastCommand?: string;
  lastExitCode?: number | null;
}

export interface IpcAgentEvent {
  type: "tool_call" | "tool_result" | "final" | "provider_error";
  name?: string;
  ok?: boolean;
  message?: string;
  detail?: string;
}

export interface IpcAgentResult {
  finalText: string;
  iterations: number;
  stopReason: "final" | "max_iterations" | "aborted" | "provider_error" | "repair_limit";
  toolCalls: Array<{ name: string; ok: boolean }>;
  checks: IpcChecksSummary;
}

export interface AgentEventPush {
  runId: string;
  event: IpcAgentEvent;
}

export interface AgentDonePush {
  runId: string;
  result: IpcAgentResult;
}

/** A pending approval the user must decide in the renderer. */
export interface ApprovalRequestPush {
  approvalId: string;
  tool: string;
  summary: string;
  detail?: string;
}

export interface IpcConnectionReport {
  ok: boolean;
  providerId: string;
  isLocal: boolean;
  baseUrl: string;
  model: string;
  models?: string[];
  toolCalling: "supported" | "unsupported" | "unknown";
  warnings: string[];
  error?: string;
  latencyMs: number;
}

export type ThemeName = "dark" | "light";

/**
 * What the renderer may see of the settings. The API key itself is NEVER
 * part of this shape — only whether one is currently set.
 */
export interface SettingsView {
  baseUrl: string;
  model: string;
  theme: ThemeName;
  /** True when an API key is in effect (session key or environment). */
  apiKeySet: boolean;
  /** True when the key in effect came from the settings UI this session. */
  sessionApiKeySet: boolean;
  /** Local vs remote classification of the current endpoint. */
  isLocal: boolean;
}

/** The only keys settings:set will ever persist. Anything else is refused. */
export type SettingsKey = "provider.baseUrl" | "provider.model" | "ui.theme";
export type SettingsPatch = Partial<Record<SettingsKey, string>>;

export interface IpcAuditEvent {
  id: number;
  sessionId: string;
  ts: string;
  kind: "tool_call" | "approval" | "session";
  tool: string;
  summary: string;
  ok: boolean;
  detail: string | null;
}

export interface IpcSessionInfo {
  id: string;
  createdAt: string;
  workspaceRoot: string | null;
  title: string | null;
}

export interface SessionDetail {
  session: IpcSessionInfo;
  events: IpcAuditEvent[];
}

export interface CheckpointData {
  id: string;
  kind: "git" | "backup";
  ref?: string;
  commit?: string;
  location?: string;
  fileCount: number;
}

/**
 * The bridge surface the preload exposes as `window.forge`. The renderer
 * codes only against this interface — it has no Node/Electron access.
 */
export interface ForgeApi {
  pickWorkspace(): Promise<IpcResult<WorkspaceInfo | null>>;
  openWorkspace(path: string): Promise<IpcResult<WorkspaceInfo>>;
  workspaceInfo(): Promise<IpcResult<WorkspaceInfo | null>>;
  listFiles(relPath: string): Promise<IpcResult<FileListData>>;
  readFile(relPath: string): Promise<IpcResult<FileReadData>>;
  gitStatus(): Promise<IpcResult<IpcGitStatus>>;
  gitDiff(): Promise<IpcResult<IpcGitDiff>>;
  runAgent(task: string): Promise<IpcResult<{ runId: string }>>;
  cancelAgent(runId: string): Promise<IpcResult<{ cancelled: boolean }>>;
  respondApproval(approvalId: string, approved: boolean): Promise<IpcResult<{ accepted: boolean }>>;
  testProvider(): Promise<IpcResult<IpcConnectionReport>>;
  getSettings(): Promise<IpcResult<SettingsView>>;
  setSettings(patch: SettingsPatch): Promise<IpcResult<SettingsView>>;
  setSessionApiKey(apiKey: string | null): Promise<IpcResult<{ apiKeySet: boolean }>>;
  listSessions(): Promise<IpcResult<IpcSessionInfo[]>>;
  getSession(id: string): Promise<IpcResult<SessionDetail>>;
  clearHistory(): Promise<IpcResult<{ sessions: number; auditEvents: number }>>;
  listAudit(limit: number): Promise<IpcResult<IpcAuditEvent[]>>;
  createCheckpoint(): Promise<IpcResult<CheckpointData>>;
  onAgentEvent(cb: (push: AgentEventPush) => void): () => void;
  onAgentDone(cb: (push: AgentDonePush) => void): () => void;
  onApprovalRequest(cb: (req: ApprovalRequestPush) => void): () => void;
}
