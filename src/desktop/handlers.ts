import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import { Agent, type AgentResult } from "../agent-core/agent.js";
import type { ModelProvider } from "../providers/types.js";
import { isLocalBaseUrl } from "../providers/types.js";
import { OpenAICompatibleProvider } from "../providers/openai-compatible.js";
import { loadConfig, type ForgeConfig } from "../shared/config.js";
import { ForgeError, toForgeError, type ErrorCode } from "../shared/errors.js";
import type { ForgeStore } from "../storage/db.js";
import { ProposalStore } from "../tools/proposals.js";
import { getTool } from "../tools/registry.js";
import { runTool, type ToolContext, type ToolResult } from "../tools/types.js";
import { Workspace } from "../workspace/workspace.js";
import { ApprovalBroker } from "./approval-broker.js";
import {
  IPC,
  type AgentDonePush,
  type AgentEventPush,
  type CheckpointData,
  type FileListData,
  type FileReadData,
  type IpcAuditEvent,
  type IpcConnectionReport,
  type IpcGitDiff,
  type IpcGitStatus,
  type IpcSessionInfo,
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

const SETTING_KEYS = new Set(["provider.baseUrl", "provider.model", "ui.theme"]);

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
  private emitFn: PushEmit | null = null;

  private workspace: Workspace | null = null;
  private sessionId: string | null = null;
  private proposals = new ProposalStore();

  private baseUrl: string;
  private model: string;
  private theme: ThemeName;
  /** Session-only API key. Memory only — never persisted anywhere. */
  private sessionApiKey: string | null = null;
  private provider: ModelProvider;

  private activeRun: { runId: string; controller: AbortController } | null = null;

  constructor(deps: DesktopCoreDeps) {
    this.store = deps.store;
    this.baseConfig = deps.baseConfig ?? loadConfig();
    // Persisted settings override the environment-derived base config.
    this.baseUrl = this.store.getSetting("provider.baseUrl") ?? this.baseConfig.provider.baseUrl;
    this.model = this.store.getSetting("provider.model") ?? this.baseConfig.provider.model;
    const theme = this.store.getSetting("ui.theme");
    this.theme = theme === "light" ? "light" : "dark";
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
    return { root: workspace.root, name: basename(workspace.root) };
  }

  workspaceInfo(): WorkspaceInfo | null {
    if (!this.workspace) return null;
    return { root: this.workspace.root, name: basename(this.workspace.root) };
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

  async gitDiff(): Promise<IpcGitDiff> {
    const data = await this.runNamedTool<IpcGitDiff>("get_git_diff", {});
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
    this.requireWorkspace();
    if (this.activeRun) {
      throw new ForgeError(
        "INVALID_INPUT",
        "A run is already in progress. Stop it or wait for it to finish before starting another.",
      );
    }
    const runId = randomUUID();
    const controller = new AbortController();
    this.activeRun = { runId, controller };
    void this.executeRun(runId, task, controller.signal);
    return { runId };
  }

  private async executeRun(runId: string, task: string, signal: AbortSignal): Promise<void> {
    let result: AgentResult;
    try {
      const agent = new Agent(this.provider, this.toolContext());
      result = await agent.run(task, {
        maxIterations: this.baseConfig.maxAgentIterations,
        signal,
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

  getSettings(): SettingsView {
    return {
      baseUrl: this.baseUrl,
      model: this.model,
      theme: this.theme,
      apiKeySet: this.effectiveApiKey() !== undefined,
      sessionApiKeySet: this.sessionApiKey !== null,
      isLocal: isLocalBaseUrl(this.baseUrl),
    };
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
    const theme = patch["ui.theme"];
    if (theme !== undefined) {
      if (theme !== "dark" && theme !== "light") {
        throw new ForgeError("INVALID_INPUT", 'ui.theme must be "dark" or "light".');
      }
      this.theme = theme;
      this.store.setSetting("ui.theme", theme);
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
