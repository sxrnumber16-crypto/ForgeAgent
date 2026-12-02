import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import { Agent, type AgentResult } from "../agent-core/agent.js";
import type { ModelProvider, ReasoningEffort } from "../providers/types.js";
import { isLocalBaseUrl } from "../providers/types.js";
import { OpenAICompatibleProvider } from "../providers/openai-compatible.js";
import { loadConfig, type ForgeConfig } from "../shared/config.js";
import { ForgeError, toForgeError, type ErrorCode } from "../shared/errors.js";
import { scanSkills } from "../skills/skills.js";
import type { ForgeStore } from "../storage/db.js";
import { ProposalStore } from "../tools/proposals.js";
import { getTool } from "../tools/registry.js";
import { runTool, type ToolContext, type ToolResult } from "../tools/types.js";
import { Workspace } from "../workspace/workspace.js";
import { ApprovalBroker } from "./approval-broker.js";
import {
  IPC,
  MAX_PROFILE_MODELS,
  type AgentDonePush,
  type AgentEventPush,
  type AppInfo,
  type CheckpointData,
  type EffortSetting,
  type FileListData,
  type FileReadData,
  type IpcAuditEvent,
  type IpcConnectionReport,
  type IpcGitDiff,
  type IpcGitStatus,
  type IpcSessionInfo,
  type IpcSkillInfo,
  type ModelListData,
  type ProfileModel,
  type ProviderProfile,
  type RecentWorkspace,
  type ScanProfileData,
  type SessionDetail,
  type SettingsView,
  type ThemeName,
  type WorkspaceInfo,
} from "./shared/ipc-types.js";

export type PushEmit = (channel: string, payload: unknown) => void;

export interface DesktopCoreDeps {
  store: ForgeStore;
  /** Base configuration (defaults to loadConfig() from the environment). */
  baseConfig?: ForgeConfig;
  /** Push channel to the renderer; may be attached later via setEmitter. */
  emit?: PushEmit;
  /** Static app facts injected by the main process (app.getVersion()). */
  appInfo?: { version: string; platform: string };
  /**
   * Directory holding the bundled skills (<name>/SKILL.md folders),
   * injected by the main process — process.resourcesPath/skills when
   * packaged, the repo's skills/ folder in dev (v1.2). Absent means
   * skills are unavailable in this context.
   */
  skillsDir?: string;
}

function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ForgeError("INVALID_INPUT", `${what} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function assertString(value: unknown, name: string, max: number): string {
  if (typeof value !== "string" || value.length === 0 || value.length > max) {
    throw new ForgeError(
      "INVALID_INPUT",
      `${name} must be a non-empty string of at most ${max} characters.`,
    );
  }
  return value;
}

const SETTING_KEYS = new Set([
  "provider.baseUrl",
  "provider.model",
  "ui.theme",
  "provider.profiles",
  "provider.activeProfileId",
  "ui.effort",
  "safety.strictApprovals",
  "skills.disabled",
]);

const RECENTS_KEY = "recentWorkspaces";
const MAX_RECENTS = 12;
const MAX_PROFILES = 25;

/**
 * Validates a decoded provider-profiles value and normalises it to the
 * v1.2 shape {id, name, baseUrl, models: [{id, enabled}], scannedAt}.
 *
 * Migration: v1.1 profiles were {id, name, baseUrl, model} — a single
 * hand-typed model. On read they become a one-item scanned list (that
 * model, enabled) with scannedAt: null, so nothing the user saved is
 * lost and the Providers page offers a Rescan to replace the guess
 * with the endpoint's real list.
 *
 * Any field outside the known set (above all an apiKey) is refused, so
 * a profile can never become a side channel for persisting a secret.
 */
function validateProfiles(value: unknown): ProviderProfile[] {
  if (!Array.isArray(value)) {
    throw new ForgeError("INVALID_INPUT", "provider.profiles must be a JSON array of profiles.");
  }
  if (value.length > MAX_PROFILES) {
    throw new ForgeError("INVALID_INPUT", `At most ${MAX_PROFILES} provider profiles are kept.`);
  }
  const seen = new Set<string>();
  return value.map((entry, i) => {
    const rec = asRecord(entry, `provider.profiles[${i}]`);
    const allowed = new Set(["id", "name", "baseUrl", "model", "models", "scannedAt"]);
    for (const key of Object.keys(rec)) {
      if (!allowed.has(key)) {
        throw new ForgeError(
          "INVALID_INPUT",
          `provider.profiles[${i}] has an unsupported field "${key}". Profiles hold no secrets — API keys are session-only and are never stored.`,
        );
      }
    }
    const id = assertString(rec["id"], `provider.profiles[${i}].id`, 100);
    const name = assertString(rec["name"], `provider.profiles[${i}].name`, 80);
    const baseUrl = assertString(rec["baseUrl"], `provider.profiles[${i}].baseUrl`, 2000);
    let models: ProfileModel[];
    let scannedAt: string | null;
    if (rec["models"] !== undefined) {
      if (!Array.isArray(rec["models"])) {
        throw new ForgeError("INVALID_INPUT", `provider.profiles[${i}].models must be an array.`);
      }
      if (rec["models"].length > MAX_PROFILE_MODELS) {
        throw new ForgeError(
          "INVALID_INPUT",
          `provider.profiles[${i}] holds more than ${MAX_PROFILE_MODELS} models.`,
        );
      }
      const modelIds = new Set<string>();
      models = rec["models"].map((m, j) => {
        const mrec = asRecord(m, `provider.profiles[${i}].models[${j}]`);
        for (const key of Object.keys(mrec)) {
          if (key !== "id" && key !== "enabled") {
            throw new ForgeError(
              "INVALID_INPUT",
              `provider.profiles[${i}].models[${j}] has an unsupported field "${key}".`,
            );
          }
        }
        const modelId = assertString(mrec["id"], `provider.profiles[${i}].models[${j}].id`, 500);
        if (typeof mrec["enabled"] !== "boolean") {
          throw new ForgeError(
            "INVALID_INPUT",
            `provider.profiles[${i}].models[${j}].enabled must be a boolean.`,
          );
        }
        if (modelIds.has(modelId)) {
          throw new ForgeError(
            "INVALID_INPUT",
            `Duplicate model id "${modelId}" in provider.profiles[${i}].`,
          );
        }
        modelIds.add(modelId);
        return { id: modelId, enabled: mrec["enabled"] };
      });
      if (rec["scannedAt"] !== null && rec["scannedAt"] !== undefined) {
        scannedAt = assertString(rec["scannedAt"], `provider.profiles[${i}].scannedAt`, 100);
      } else {
        scannedAt = null;
      }
    } else {
      // v1.1 legacy shape: migrate the single typed model.
      const legacyModel = rec["model"];
      models =
        typeof legacyModel === "string" && legacyModel.length > 0
          ? [{ id: legacyModel, enabled: true }]
          : [];
      scannedAt = null;
    }
    if (seen.has(id)) {
      throw new ForgeError("INVALID_INPUT", `Duplicate provider profile id: ${id}`);
    }
    seen.add(id);
    return { id, name, baseUrl, models, scannedAt };
  });
}

/** The profile's enabled model ids, in scanned order. */
function enabledModelIds(profile: ProviderProfile): string[] {
  return profile.models.filter((m) => m.enabled).map((m) => m.id);
}

/** Parses the persisted disabled-skills JSON; corrupt values mean none. */
function readDisabledSkills(store: ForgeStore): string[] {
  const raw = store.getSetting("skills.disabled");
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === "string").slice(0, 100);
  } catch {
    return [];
  }
}

/** Stored profiles, tolerant of a corrupt value (treated as none). */
function readProfiles(store: ForgeStore): ProviderProfile[] {
  const raw = store.getSetting("provider.profiles");
  if (!raw) return [];
  try {
    return validateProfiles(JSON.parse(raw) as unknown);
  } catch {
    return [];
  }
}

/**
 * All desktop IPC handler logic, with Electron kept out: the main process
 * (main.ts) only owns the window, the folder dialog, and envelope
 * wrapping, and delegates everything here. That makes this class unit
 * testable in plain vitest.
 *
 * Wiring mirrors the CLI exactly (config → store → workspace → agent):
 * one ForgeStore, one current Workspace, one provider instance rebuilt
 * when provider settings change, one ProposalStore per workspace, and
 * approvals routed through the ApprovalBroker.
 */
export class DesktopCore {
  readonly broker = new ApprovalBroker();

  private readonly store: ForgeStore;
  private readonly baseConfig: ForgeConfig;
  private readonly appInfoDeps: { version: string; platform: string } | undefined;
  private emitFn: PushEmit | null = null;

  private workspace: Workspace | null = null;
  private sessionId: string | null = null;
  private proposals = new ProposalStore();

  private baseUrl: string;
  private model: string;
  private theme: ThemeName;
  private profiles: ProviderProfile[];
  private activeProfileId: string | null;
  private effort: EffortSetting;
  private strictApprovals: boolean;
  private skillsDisabled: string[];
  private readonly skillsDir: string | undefined;
  /** Session-only API key. Memory only — never persisted anywhere. */
  private sessionApiKey: string | null = null;
  private provider: ModelProvider;

  private activeRun: {
    runId: string;
    controller: AbortController;
    effort?: ReasoningEffort;
  } | null = null;

  constructor(deps: DesktopCoreDeps) {
    this.store = deps.store;
    this.baseConfig = deps.baseConfig ?? loadConfig();
    this.appInfoDeps = deps.appInfo;
    this.skillsDir = deps.skillsDir;
    // Persisted settings override the environment-derived base config.
    this.baseUrl = this.store.getSetting("provider.baseUrl") ?? this.baseConfig.provider.baseUrl;
    this.model = this.store.getSetting("provider.model") ?? this.baseConfig.provider.model;
    const theme = this.store.getSetting("ui.theme");
    this.theme = theme === "light" || theme === "system" ? theme : "dark";
    this.profiles = readProfiles(this.store);
    const active = this.store.getSetting("provider.activeProfileId");
    this.activeProfileId = active && this.profiles.some((p) => p.id === active) ? active : null;
    const effort = this.store.getSetting("ui.effort");
    this.effort = effort === "low" || effort === "medium" || effort === "high" ? effort : "auto";
    this.strictApprovals = this.store.getSetting("safety.strictApprovals") === "true";
    this.skillsDisabled = readDisabledSkills(this.store);
    this.provider = this.buildProvider();
    if (deps.emit) this.setEmitter(deps.emit);
  }

  /** Attach/detach the renderer push channel (window created/destroyed). */
  setEmitter(emit: PushEmit | null): void {
    this.emitFn = emit;
    this.broker.setEmitter(emit ? (req) => emit(IPC.approvalRequest, req) : null);
  }

  /** Window closed: pending approvals deny; pushes go nowhere. */
  onWindowClosed(): void {
    this.broker.denyAll();
    this.setEmitter(null);
  }

  /** App shutdown: stop any run and deny anything pending. */
  shutdown(): void {
    if (this.activeRun) this.activeRun.controller.abort();
    this.broker.denyAll();
    this.setEmitter(null);
  }

  private emitPush(channel: string, payload: unknown): void {
    try {
      this.emitFn?.(channel, payload);
    } catch {
      // Renderer went away mid-push; the run itself stays consistent.
    }
  }

  private effectiveApiKey(): string | undefined {
    return this.sessionApiKey ?? this.baseConfig.provider.apiKey;
  }

  private buildProvider(): ModelProvider {
    const apiKey = this.effectiveApiKey();
    return new OpenAICompatibleProvider({
      baseUrl: this.baseUrl,
      model: this.model,
      ...(apiKey ? { apiKey } : {}),
      timeoutMs: this.baseConfig.provider.timeoutMs,
    });
  }

  private requireWorkspace(): Workspace {
    if (!this.workspace) {
      throw new ForgeError("WORKSPACE_ERROR", "No workspace is open. Open a folder first.");
    }
    return this.workspace;
  }

  private toolContext(): ToolContext {
    const workspace = this.requireWorkspace();
    if (!this.sessionId) {
      throw new ForgeError("WORKSPACE_ERROR", "No desktop session is open for this workspace.");
    }
    return {
      workspace,
      store: this.store,
      sessionId: this.sessionId,
      approvals: this.broker.handler,
      proposals: this.proposals,
      policy: { strictApprovals: this.strictApprovals },
      ...(this.skillsDir
        ? { skills: { dir: this.skillsDir, disabled: new Set(this.skillsDisabled) } }
        : {}),
    };
  }

  private unwrap<T>(result: ToolResult): T {
    if (!result.ok) {
      throw new ForgeError(result.error.code as ErrorCode, result.error.message);
    }
    return result.data as T;
  }

  private async runNamedTool<T>(name: string, input: unknown): Promise<T> {
    const tool = getTool(name);
    if (!tool) throw new ForgeError("INTERNAL", `Tool not registered: ${name}`);
    const result = await runTool(tool, this.toolContext(), input);
    return this.unwrap<T>(result);
  }

  // ---- workspace ------------------------------------------------------

  async openWorkspace(raw: unknown): Promise<WorkspaceInfo> {
    return this.openFromPayload(raw);
  }

  /**
   * Opens an existing folder by path with no dialog involved (the Home
   * screen's project rows). Workspace.open validates that the path exists
   * and is a directory and refuses with a typed WORKSPACE_ERROR otherwise.
   */
  async openWorkspacePath(raw: unknown): Promise<WorkspaceInfo> {
    return this.openFromPayload(raw);
  }

  private async openFromPayload(raw: unknown): Promise<WorkspaceInfo> {
    const rec = asRecord(raw, "workspace:open payload");
    const path = assertString(rec["path"], "path", 4096);
    if (this.activeRun) {
      this.activeRun.controller.abort();
      this.broker.denyAll();
      this.activeRun = null;
    }
    const workspace = await Workspace.open(path);
    this.workspace = workspace;
    this.proposals = new ProposalStore();
    this.sessionId = this.store.createSession(workspace.root, "desktop");
    this.recordRecent(workspace.root);
    return { root: workspace.root, name: basename(workspace.root) };
  }

  workspaceInfo(): WorkspaceInfo | null {
    if (!this.workspace) return null;
    return { root: this.workspace.root, name: basename(this.workspace.root) };
  }

  /** Recently opened workspaces, most recent first (Home screen). */
  listRecents(): RecentWorkspace[] {
    return this.readRecents();
  }

  private readRecents(): RecentWorkspace[] {
    const raw = this.store.getSetting(RECENTS_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      const out: RecentWorkspace[] = [];
      for (const entry of parsed) {
        if (typeof entry !== "object" || entry === null) continue;
        const rec = entry as Record<string, unknown>;
        if (
          typeof rec["root"] === "string" &&
          typeof rec["name"] === "string" &&
          typeof rec["lastOpenedAt"] === "string"
        ) {
          out.push({
            root: rec["root"],
            name: rec["name"],
            lastOpenedAt: rec["lastOpenedAt"],
          });
        }
      }
      return out.slice(0, MAX_RECENTS);
    } catch {
      return [];
    }
  }

  private recordRecent(root: string): void {
    const rest = this.readRecents().filter((r) => r.root !== root);
    const recents: RecentWorkspace[] = [
      { root, name: basename(root), lastOpenedAt: new Date().toISOString() },
      ...rest,
    ].slice(0, MAX_RECENTS);
    this.store.setSetting(RECENTS_KEY, JSON.stringify(recents));
  }

  // ---- files & git ----------------------------------------------------

  async listFiles(raw: unknown): Promise<FileListData> {
    const rec = asRecord(raw, "files:list payload");
    const relPath =
      rec["relPath"] === undefined ? "." : assertString(rec["relPath"], "relPath", 500);
    const workspace = this.requireWorkspace();
    const r = await workspace.listDir(relPath);
    const out: FileListData = { path: r.path, entries: r.entries };
    return out;
  }

  async readFile(raw: unknown): Promise<FileReadData> {
    const rec = asRecord(raw, "files:read payload");
    const relPath = assertString(rec["relPath"], "relPath", 500);
    const workspace = this.requireWorkspace();
    const r = await workspace.readFile(relPath);
    const out: FileReadData = {
      path: r.path,
      content: r.content,
      bytes: r.bytes,
      truncated: r.truncated,
    };
    return out;
  }

  async gitStatus(): Promise<IpcGitStatus> {
    const data = await this.runNamedTool<IpcGitStatus>("get_git_status", {});
    return data;
  }

  async gitDiff(raw?: unknown): Promise<IpcGitDiff> {
    let input: { path?: string } = {};
    if (raw !== undefined && raw !== null) {
      const rec = asRecord(raw, "git:diff payload");
      if (rec["path"] !== undefined) {
        input = { path: assertString(rec["path"], "path", 500) };
      }
    }
    const data = await this.runNamedTool<IpcGitDiff>("get_git_diff", input);
    return data;
  }

  async createCheckpoint(): Promise<CheckpointData> {
    const data = await this.runNamedTool<CheckpointData>("create_checkpoint", {});
    return data;
  }

  // ---- agent runs -----------------------------------------------------

  runAgent(raw: unknown): { runId: string } {
    const rec = asRecord(raw, "agent:run payload");
    const task = assertString(rec["task"], "task", 20000).trim();
    if (!task) throw new ForgeError("INVALID_INPUT", "The task is empty.");
    // Effort (v1.2): the composer sends its current effort choice with
    // the run; absent means the persisted ui.effort setting. "auto"
    // sends no reasoning_effort field to the provider at all.
    let effort: EffortSetting = this.effort;
    if (rec["effort"] !== undefined) {
      const e = rec["effort"];
      if (e !== "auto" && e !== "low" && e !== "medium" && e !== "high") {
        throw new ForgeError("INVALID_INPUT", 'effort must be "auto", "low", "medium", or "high".');
      }
      effort = e;
    }
    this.requireWorkspace();
    if (this.activeRun) {
      throw new ForgeError(
        "INVALID_INPUT",
        "A run is already in progress. Stop it or wait for it to finish before starting another.",
      );
    }
    this.assertRunnableModel();
    const runId = randomUUID();
    const controller = new AbortController();
    this.activeRun = {
      runId,
      controller,
      ...(effort !== "auto" ? { effort } : {}),
    };
    void this.executeRun(runId, task, controller.signal);
    return { runId };
  }

  /**
   * The honest no-model gate (v1.2). With an active profile, the model
   * must come from its scanned list: a profile with no scanned models
   * at all (server was down at add time, never rescanned) or with every
   * model disabled cannot run, and the error says exactly what to do —
   * a run must never silently fall back to a hand-typed name that the
   * endpoint may not even serve. When the live model is not among the
   * profile's enabled models, it is corrected to the first enabled one.
   */
  private assertRunnableModel(): void {
    const profile = this.activeProfileId
      ? this.profiles.find((p) => p.id === this.activeProfileId)
      : undefined;
    if (!profile) {
      if (!this.model) {
        throw new ForgeError(
          "PROVIDER_ERROR",
          "No model is configured. Add a provider in Settings → Providers — its models are scanned automatically — or pick a model in Settings → Models.",
        );
      }
      return;
    }
    if (profile.models.length === 0) {
      throw new ForgeError(
        "PROVIDER_ERROR",
        `No models scanned for provider "${profile.name}" — rescan it in Settings → Providers, or check that the server at ${profile.baseUrl} is running.`,
      );
    }
    const enabled = enabledModelIds(profile);
    if (enabled.length === 0) {
      throw new ForgeError(
        "PROVIDER_ERROR",
        `All models of provider "${profile.name}" are disabled — enable at least one in Settings → Models.`,
      );
    }
    if (!enabled.includes(this.model)) {
      this.model = enabled[0] as string;
      this.store.setSetting("provider.model", this.model);
      this.provider = this.buildProvider();
    }
  }

  private async executeRun(runId: string, task: string, signal: AbortSignal): Promise<void> {
    let result: AgentResult;
    try {
      const effort = this.activeRun?.runId === runId ? this.activeRun.effort : undefined;
      const agent = new Agent(this.provider, this.toolContext());
      result = await agent.run(task, {
        maxIterations: this.baseConfig.maxAgentIterations,
        signal,
        ...(effort ? { effort } : {}),
        onEvent: (event) => {
          const push: AgentEventPush = { runId, event };
          this.emitPush(IPC.agentEvent, push);
        },
      });
    } catch (err) {
      const fe = toForgeError(err);
      result = {
        finalText: `Internal error (${fe.code}): ${fe.message}`,
        iterations: 0,
        stopReason: "provider_error",
        toolCalls: [],
        checks: { status: "not_run", attempts: 0 },
      };
    } finally {
      if (this.activeRun?.runId === runId) this.activeRun = null;
    }
    const done: AgentDonePush = { runId, result };
    this.emitPush(IPC.agentDone, done);
  }

  cancelAgent(raw: unknown): { cancelled: boolean } {
    const rec = asRecord(raw, "agent:cancel payload");
    const runId = assertString(rec["runId"], "runId", 200);
    if (this.activeRun && this.activeRun.runId === runId) {
      this.activeRun.controller.abort();
      this.broker.denyAll();
      return { cancelled: true };
    }
    return { cancelled: false };
  }

  get hasActiveRun(): boolean {
    return this.activeRun !== null;
  }

  // ---- approvals ------------------------------------------------------

  respondApproval(raw: unknown): { accepted: boolean } {
    const rec = asRecord(raw, "approval:respond payload");
    const approvalId = assertString(rec["approvalId"], "approvalId", 200);
    if (typeof rec["approved"] !== "boolean") {
      throw new ForgeError("INVALID_INPUT", "approved must be a boolean.");
    }
    return { accepted: this.broker.respond(approvalId, rec["approved"]) };
  }

  // ---- provider & settings ---------------------------------------------

  async testProvider(): Promise<IpcConnectionReport> {
    const report = await this.provider.testConnection();
    const out: IpcConnectionReport = report;
    return out;
  }

  /**
   * The model ids the ACTIVE endpoint reports. This is the same
   * GET /models call the connection test makes; when the endpoint does
   * not answer, the failure surfaces as a typed error — never as an
   * empty list pretending the endpoint has no models.
   */
  async listModels(): Promise<ModelListData> {
    const report = await this.provider.testConnection();
    if (!report.ok) {
      throw new ForgeError(
        "PROVIDER_ERROR",
        report.error ?? "The provider endpoint did not answer.",
      );
    }
    return { models: report.models ?? [], baseUrl: report.baseUrl, isLocal: report.isLocal };
  }

  /**
   * Scans ONE endpoint for its models (v1.2): the same GET /models the
   * connection test makes, against an arbitrary baseUrl, so adding or
   * rescanning a provider profile never requires typing a model name.
   * The session API key (when set) is used for the scan, exactly as it
   * would be for runs against that endpoint. A failed scan is a typed
   * PROVIDER_ERROR — never an empty list pretending success.
   */
  async scanProfile(raw: unknown): Promise<ScanProfileData> {
    const rec = asRecord(raw, "provider:scanProfile payload");
    const baseUrl = assertString(rec["baseUrl"], "baseUrl", 2000);
    const apiKey = this.effectiveApiKey();
    const provider = new OpenAICompatibleProvider({
      baseUrl,
      model: "",
      ...(apiKey ? { apiKey } : {}),
      timeoutMs: this.baseConfig.provider.timeoutMs,
    });
    const report = await provider.testConnection();
    if (!report.ok) {
      throw new ForgeError(
        "PROVIDER_ERROR",
        report.error ?? `The endpoint at ${baseUrl} did not answer.`,
      );
    }
    return {
      models: (report.models ?? []).slice(0, MAX_PROFILE_MODELS),
      baseUrl: report.baseUrl,
      isLocal: report.isLocal,
    };
  }

  /**
   * The bundled skills for the Skills settings page: name, description,
   * the user's enabled flag, and the full body for the preview. Skills
   * are scanned from the injected directory on every call, so toggling
   * and rescanning need no restart. No directory injected → empty list.
   */
  async listSkills(): Promise<IpcSkillInfo[]> {
    if (!this.skillsDir) return [];
    const disabled = new Set(this.skillsDisabled);
    const scanned = await scanSkills(this.skillsDir);
    return scanned.map((s) => ({
      name: s.name,
      description: s.description,
      enabled: !disabled.has(s.name),
      body: s.body,
    }));
  }

  /** Static app facts for the General settings page. */
  appInfo(): AppInfo {
    return {
      version: this.appInfoDeps?.version ?? "unknown",
      dbPath: this.store.path,
      platform: this.appInfoDeps?.platform ?? process.platform,
      ...(this.skillsDir ? { skillsDir: this.skillsDir } : {}),
    };
  }

  getSettings(): SettingsView {
    return {
      baseUrl: this.baseUrl,
      model: this.model,
      theme: this.theme,
      apiKeySet: this.effectiveApiKey() !== undefined,
      sessionApiKeySet: this.sessionApiKey !== null,
      isLocal: isLocalBaseUrl(this.baseUrl),
      profiles: this.profiles.map((p) => ({
        ...p,
        models: p.models.map((m) => ({ ...m })),
      })),
      activeProfileId: this.activeProfileId,
      effort: this.effort,
      strictApprovals: this.strictApprovals,
    };
  }

  /**
   * The model a profile contributes when it becomes active: the live
   * model when it is one of the profile's enabled models (switching
   * away and back keeps your pick), else the first enabled model, else
   * "" (no enabled models — runs will refuse with the honest error).
   */
  private profileModel(profile: ProviderProfile): string {
    const enabled = enabledModelIds(profile);
    if (enabled.includes(this.model)) return this.model;
    return enabled[0] ?? "";
  }

  /** Points the live config at the active profile, if one is set.
   * Returns true when the live endpoint/model actually changed. */
  private applyActiveProfile(): boolean {
    if (!this.activeProfileId) return false;
    const profile = this.profiles.find((p) => p.id === this.activeProfileId);
    if (!profile) return false;
    const model = this.profileModel(profile);
    if (profile.baseUrl === this.baseUrl && model === this.model) return false;
    this.baseUrl = profile.baseUrl;
    this.model = model;
    this.store.setSetting("provider.baseUrl", this.baseUrl);
    this.store.setSetting("provider.model", this.model);
    return true;
  }

  /**
   * After a direct endpoint/model edit, the "active profile" link is
   * only kept while the live config still belongs to that profile: the
   * baseUrl must match and the live model must be one of the profile's
   * scanned models. The settings view never claims a profile is active
   * when it is not what the agent would actually call.
   */
  private syncActiveProfileLink(): void {
    if (!this.activeProfileId) return;
    const profile = this.profiles.find((p) => p.id === this.activeProfileId);
    if (!profile || profile.baseUrl !== this.baseUrl) {
      this.activeProfileId = null;
      this.store.setSetting("provider.activeProfileId", "");
      return;
    }
    if (
      this.model !== "" &&
      profile.models.length > 0 &&
      !profile.models.some((m) => m.id === this.model)
    ) {
      this.activeProfileId = null;
      this.store.setSetting("provider.activeProfileId", "");
    }
  }

  setSettings(raw: unknown): SettingsView {
    const patch = asRecord(raw, "settings:set payload");
    for (const key of Object.keys(patch)) {
      if (/api[-_]?key/i.test(key)) {
        throw new ForgeError(
          "INVALID_INPUT",
          `Refusing to store "${key}": API keys are kept in memory for the session only and are never persisted.`,
        );
      }
      if (!SETTING_KEYS.has(key)) {
        throw new ForgeError("INVALID_INPUT", `Unknown settings key: ${key}`);
      }
    }
    let providerChanged = false;
    const baseUrl = patch["provider.baseUrl"];
    if (baseUrl !== undefined) {
      this.baseUrl = assertString(baseUrl, "provider.baseUrl", 2000);
      this.store.setSetting("provider.baseUrl", this.baseUrl);
      providerChanged = true;
    }
    const model = patch["provider.model"];
    if (model !== undefined) {
      this.model = assertString(model, "provider.model", 500);
      this.store.setSetting("provider.model", this.model);
      providerChanged = true;
    }
    let profilesTouched = false;
    const profilesRaw = patch["provider.profiles"];
    if (profilesRaw !== undefined) {
      const json = assertString(profilesRaw, "provider.profiles", 100_000);
      let parsed: unknown;
      try {
        parsed = JSON.parse(json) as unknown;
      } catch {
        throw new ForgeError("INVALID_INPUT", "provider.profiles must be a JSON array.");
      }
      this.profiles = validateProfiles(parsed);
      this.store.setSetting("provider.profiles", JSON.stringify(this.profiles));
      profilesTouched = true;
    }
    const activeRaw = patch["provider.activeProfileId"];
    if (activeRaw !== undefined) {
      if (typeof activeRaw !== "string" || activeRaw.length > 200) {
        throw new ForgeError("INVALID_INPUT", "provider.activeProfileId must be a profile id.");
      }
      if (activeRaw !== "" && !this.profiles.some((p) => p.id === activeRaw)) {
        throw new ForgeError("INVALID_INPUT", `Unknown provider profile id: ${activeRaw}`);
      }
      this.activeProfileId = activeRaw === "" ? null : activeRaw;
      this.store.setSetting("provider.activeProfileId", activeRaw);
      profilesTouched = true;
    }
    if (profilesTouched) {
      // A deleted active profile clears the link; a set/edited active
      // profile re-points the live config at it.
      if (this.activeProfileId && !this.profiles.some((p) => p.id === this.activeProfileId)) {
        this.activeProfileId = null;
        this.store.setSetting("provider.activeProfileId", "");
      }
      if (this.applyActiveProfile()) providerChanged = true;
    } else if (providerChanged) {
      this.syncActiveProfileLink();
    }
    const theme = patch["ui.theme"];
    if (theme !== undefined) {
      if (theme !== "dark" && theme !== "light" && theme !== "system") {
        throw new ForgeError("INVALID_INPUT", 'ui.theme must be "dark", "light", or "system".');
      }
      this.theme = theme;
      this.store.setSetting("ui.theme", theme);
    }
    const effortRaw = patch["ui.effort"];
    if (effortRaw !== undefined) {
      if (
        effortRaw !== "auto" &&
        effortRaw !== "low" &&
        effortRaw !== "medium" &&
        effortRaw !== "high"
      ) {
        throw new ForgeError(
          "INVALID_INPUT",
          'ui.effort must be "auto", "low", "medium", or "high".',
        );
      }
      this.effort = effortRaw;
      this.store.setSetting("ui.effort", effortRaw);
    }
    const strictRaw = patch["safety.strictApprovals"];
    if (strictRaw !== undefined) {
      if (strictRaw !== "true" && strictRaw !== "false") {
        throw new ForgeError("INVALID_INPUT", 'safety.strictApprovals must be "true" or "false".');
      }
      this.strictApprovals = strictRaw === "true";
      this.store.setSetting("safety.strictApprovals", strictRaw);
    }
    const skillsRaw = patch["skills.disabled"];
    if (skillsRaw !== undefined) {
      const json = assertString(skillsRaw, "skills.disabled", 20_000);
      let parsed: unknown;
      try {
        parsed = JSON.parse(json) as unknown;
      } catch {
        throw new ForgeError("INVALID_INPUT", "skills.disabled must be a JSON array of names.");
      }
      if (
        !Array.isArray(parsed) ||
        parsed.length > 100 ||
        !parsed.every((x) => typeof x === "string" && x.length <= 100)
      ) {
        throw new ForgeError(
          "INVALID_INPUT",
          "skills.disabled must be a JSON array of at most 100 skill names.",
        );
      }
      this.skillsDisabled = parsed as string[];
      this.store.setSetting("skills.disabled", JSON.stringify(this.skillsDisabled));
    }
    if (providerChanged) this.provider = this.buildProvider();
    return this.getSettings();
  }

  /**
   * Accepts the API key from the settings UI. The key lives ONLY in this
   * process's memory and in the provider instance built from it — it is
   * never written to SQLite, logs, audit rows, or renderer state.
   */
  setSessionApiKey(raw: unknown): { apiKeySet: boolean } {
    const rec = asRecord(raw, "provider:setSessionApiKey payload");
    const value = rec["apiKey"];
    if (value !== null && typeof value !== "string") {
      throw new ForgeError("INVALID_INPUT", "apiKey must be a string or null.");
    }
    const trimmed = typeof value === "string" ? value.trim() : null;
    if (trimmed && trimmed.length > 500) {
      throw new ForgeError("INVALID_INPUT", "apiKey is too long (max 500 characters).");
    }
    this.sessionApiKey = trimmed ? trimmed : null;
    this.provider = this.buildProvider();
    return { apiKeySet: this.effectiveApiKey() !== undefined };
  }

  // ---- sessions, history, audit ----------------------------------------

  listSessions(): IpcSessionInfo[] {
    const sessions: IpcSessionInfo[] = this.store.listSessions();
    return sessions;
  }

  getSession(raw: unknown): SessionDetail {
    const rec = asRecord(raw, "sessions:get payload");
    const id = assertString(rec["id"], "id", 200);
    const session = this.store.getSession(id);
    if (!session) {
      throw new ForgeError("NOT_FOUND", `No stored session with id ${id}.`);
    }
    const events: IpcAuditEvent[] = this.store.listAudit(id);
    const out: SessionDetail = { session, events };
    return out;
  }

  clearHistory(): { sessions: number; auditEvents: number } {
    return this.store.clearHistory();
  }

  listAudit(raw: unknown): IpcAuditEvent[] {
    const rec = asRecord(raw, "audit:list payload");
    const rawLimit = rec["limit"];
    const limit =
      typeof rawLimit === "number" && Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(Math.floor(rawLimit), 500))
        : 100;
    const events: IpcAuditEvent[] = this.store.listAuditRecent(limit);
    return events;
  }
}
