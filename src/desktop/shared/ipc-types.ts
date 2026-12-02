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
  workspaceOpenPath: "workspace:openPath",
  workspaceRecents: "workspace:recents",
  workspaceInfo: "workspace:info",
  filesList: "files:list",
  filesRead: "files:read",
  gitStatus: "git:status",
  gitDiff: "git:diff",
  agentRun: "agent:run",
  agentCancel: "agent:cancel",
  approvalRespond: "approval:respond",
  providerTest: "provider:test",
  providerListModels: "provider:listModels",
  providerScanProfile: "provider:scanProfile",
  skillsList: "skills:list",
  appInfo: "app:info",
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

/** A recently opened workspace, persisted across launches (Home screen). */
export interface RecentWorkspace {
  root: string;
  name: string;
  /** ISO timestamp of the most recent successful open. */
  lastOpenedAt: string;
}

/** One model a provider scan reported, with the user's on/off choice. */
export interface ProfileModel {
  id: string;
  enabled: boolean;
}

/**
 * A saved provider profile (Providers settings page). No secrets — the
 * API key is never part of a profile; it stays session-only. Since
 * v1.2 a profile carries the models its endpoint reported at scan time
 * (no hand-typed model name): `models` is that scanned list with
 * per-model enable flags, and `scannedAt` is when the scan ran (null
 * when the scan has never succeeded — e.g. the server was down when
 * the profile was added, or the profile predates v1.2 and was migrated
 * from the old single-model shape).
 */
export interface ProviderProfile {
  id: string;
  name: string;
  baseUrl: string;
  models: ProfileModel[];
  scannedAt: string | null;
}

/** Result of scanning one endpoint for its models (provider:scanProfile). */
export interface ScanProfileData {
  models: string[];
  baseUrl: string;
  isLocal: boolean;
}

/** Hard cap on models kept per provider profile. */
export const MAX_PROFILE_MODELS = 200;

/**
 * Merges a fresh scan into a profile's stored model list (Rescan):
 * ids that persist keep their enabled flag, new ids default to
 * enabled, vanished ids are dropped, duplicates collapse, and the
 * result is capped at MAX_PROFILE_MODELS. Pure and shared so the
 * renderer and the tests exercise exactly the same rule.
 */
export function mergeScannedModels(existing: ProfileModel[], scannedIds: string[]): ProfileModel[] {
  const prev = new Map(existing.map((m) => [m.id, m.enabled]));
  const seen = new Set<string>();
  const out: ProfileModel[] = [];
  for (const id of scannedIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, enabled: prev.get(id) ?? true });
    if (out.length >= MAX_PROFILE_MODELS) break;
  }
  return out;
}

/** Reasoning-effort setting: "auto" sends no effort field at all. */
export type EffortSetting = "auto" | "low" | "medium" | "high";

/** One bundled skill as the Skills settings page shows it. */
export interface IpcSkillInfo {
  name: string;
  description: string;
  enabled: boolean;
  /** Full skill body (frontmatter removed) for the expandable preview. */
  body: string;
}

/** Static app facts for the General settings page. */
export interface AppInfo {
  version: string;
  /** Path of the SQLite database holding sessions/audit/settings. */
  dbPath: string;
  platform: string;
  /** Directory the bundled skills are loaded from (v1.2). */
  skillsDir?: string;
}

/** The model ids the active endpoint reports (Models settings page). */
export interface ModelListData {
  models: string[];
  baseUrl: string;
  isLocal: boolean;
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
  /** "outside_access" when the request is a file tool asking to touch a
   * path outside the open workspace (v1.2); absent for ordinary tool
   * approvals. */
  kind?: string;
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

export type ThemeName = "dark" | "light" | "system";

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
  /** Saved provider profiles (Providers page). */
  profiles: ProviderProfile[];
  /** The profile whose endpoint/model the live config currently mirrors,
   * or null when the live config was set directly (no profile active). */
  activeProfileId: string | null;
  /** Reasoning effort for runs: "auto" sends no effort field (v1.2). */
  effort: EffortSetting;
  /** Strict approval mode: every edit and command asks (v1.2). */
  strictApprovals: boolean;
}

/** The only keys settings:set will ever persist. Anything else is refused.
 * "provider.profiles" carries a JSON array of ProviderProfile;
 * "provider.activeProfileId" carries a profile id ("" clears it);
 * "ui.effort" carries an EffortSetting; "safety.strictApprovals"
 * carries "true"/"false"; "skills.disabled" carries a JSON array of
 * disabled skill names. */
export type SettingsKey =
  | "provider.baseUrl"
  | "provider.model"
  | "ui.theme"
  | "provider.profiles"
  | "provider.activeProfileId"
  | "ui.effort"
  | "safety.strictApprovals"
  | "skills.disabled";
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
  /** Open an existing folder by path, without a dialog (Home screen). */
  openWorkspacePath(path: string): Promise<IpcResult<WorkspaceInfo>>;
  listRecents(): Promise<IpcResult<RecentWorkspace[]>>;
  workspaceInfo(): Promise<IpcResult<WorkspaceInfo | null>>;
  listFiles(relPath: string): Promise<IpcResult<FileListData>>;
  readFile(relPath: string): Promise<IpcResult<FileReadData>>;
  gitStatus(): Promise<IpcResult<IpcGitStatus>>;
  gitDiff(path?: string): Promise<IpcResult<IpcGitDiff>>;
  runAgent(task: string, effort?: EffortSetting): Promise<IpcResult<{ runId: string }>>;
  cancelAgent(runId: string): Promise<IpcResult<{ cancelled: boolean }>>;
  respondApproval(approvalId: string, approved: boolean): Promise<IpcResult<{ accepted: boolean }>>;
  testProvider(): Promise<IpcResult<IpcConnectionReport>>;
  /** Model ids reported by the active endpoint (GET /models). */
  listModels(): Promise<IpcResult<ModelListData>>;
  /** Scan ONE endpoint for its models (GET /models) — used when a
   * provider profile is added or rescanned (v1.2). */
  scanProfile(baseUrl: string): Promise<IpcResult<ScanProfileData>>;
  /** Bundled skills with their enabled flags and bodies (v1.2). */
  listSkills(): Promise<IpcResult<IpcSkillInfo[]>>;
  appInfo(): Promise<IpcResult<AppInfo>>;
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
