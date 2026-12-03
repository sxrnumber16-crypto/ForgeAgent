import { contextBridge, ipcRenderer } from "electron";
import {
  IPC,
  type AgentDonePush,
  type AgentEventPush,
  type ApprovalRequestPush,
  type ForgeApi,
  type QuestionRequestPush,
} from "./shared/ipc-types.js";

/**
 * The preload bridge: the ONLY surface the renderer gets. It exposes the
 * typed `window.forge` API from the IPC contract and nothing else — no
 * `ipcRenderer`, no Node, no Electron objects cross the bridge. Runs
 * sandboxed with context isolation (see main.ts webPreferences).
 */

function subscribe<T>(channel: string): (cb: (payload: T) => void) => () => void {
  return (cb) => {
    const listener = (_event: unknown, payload: T): void => cb(payload);
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  };
}

const api: ForgeApi = {
  pickWorkspace: () => ipcRenderer.invoke(IPC.workspacePick),
  openWorkspace: (path) => ipcRenderer.invoke(IPC.workspaceOpen, { path }),
  openWorkspacePath: (path) => ipcRenderer.invoke(IPC.workspaceOpenPath, { path }),
  listRecents: () => ipcRenderer.invoke(IPC.workspaceRecents),
  workspaceInfo: () => ipcRenderer.invoke(IPC.workspaceInfo),
  listFiles: (relPath) => ipcRenderer.invoke(IPC.filesList, { relPath }),
  readFile: (relPath) => ipcRenderer.invoke(IPC.filesRead, { relPath }),
  gitStatus: () => ipcRenderer.invoke(IPC.gitStatus),
  gitDiff: (path) => ipcRenderer.invoke(IPC.gitDiff, path === undefined ? {} : { path }),
  runAgent: (task, effort, attachments, mode) =>
    ipcRenderer.invoke(IPC.agentRun, {
      task,
      ...(effort === undefined ? {} : { effort }),
      ...(attachments === undefined ? {} : { attachments }),
      ...(mode === undefined ? {} : { mode }),
    }),
  setMode: (mode) => ipcRenderer.invoke(IPC.agentSetMode, { mode }),
  resumeSession: (id) => ipcRenderer.invoke(IPC.sessionsResume, { id }),
  listAllFiles: () => ipcRenderer.invoke(IPC.filesListAll),
  compactNow: () => ipcRenderer.invoke(IPC.agentCompact),
  respondQuestion: (questionId, answer) =>
    ipcRenderer.invoke(IPC.questionRespond, { questionId, answer }),
  onQuestionRequest: subscribe<QuestionRequestPush>(IPC.questionRequest),
  cancelAgent: (runId) => ipcRenderer.invoke(IPC.agentCancel, { runId }),
  respondApproval: (approvalId, approved) =>
    ipcRenderer.invoke(IPC.approvalRespond, { approvalId, approved }),
  testProvider: () => ipcRenderer.invoke(IPC.providerTest),
  listModels: () => ipcRenderer.invoke(IPC.providerListModels),
  scanProfile: (baseUrl, opts) =>
    ipcRenderer.invoke(IPC.providerScanProfile, {
      baseUrl,
      ...(opts?.apiKey ? { apiKey: opts.apiKey } : {}),
      ...(opts?.profileId ? { profileId: opts.profileId } : {}),
    }),
  listPresets: () => ipcRenderer.invoke(IPC.providerListPresets),
  setProfileApiKey: (profileId, apiKey) =>
    ipcRenderer.invoke(IPC.providerSetProfileApiKey, { profileId, apiKey }),
  listSkills: () => ipcRenderer.invoke(IPC.skillsList),
  listCommands: () => ipcRenderer.invoke(IPC.commandsList),
  mcpStatus: () => ipcRenderer.invoke(IPC.mcpStatus),
  restartMcpServer: (name) => ipcRenderer.invoke(IPC.mcpRestart, { name }),
  appInfo: () => ipcRenderer.invoke(IPC.appInfo),
  getSettings: () => ipcRenderer.invoke(IPC.settingsGet),
  setSettings: (patch) => ipcRenderer.invoke(IPC.settingsSet, patch),
  setSessionApiKey: (apiKey) => ipcRenderer.invoke(IPC.providerSetSessionApiKey, { apiKey }),
  listSessions: () => ipcRenderer.invoke(IPC.sessionsList),
  getSession: (id) => ipcRenderer.invoke(IPC.sessionsGet, { id }),
  newSession: () => ipcRenderer.invoke(IPC.sessionsNew),
  undoState: () => ipcRenderer.invoke(IPC.checkpointUndoState),
  undoLastTurn: () => ipcRenderer.invoke(IPC.checkpointUndo),
  createWorktree: (path) =>
    ipcRenderer.invoke(IPC.workspaceWorktree, path === undefined ? {} : { path }),
  openInVsCode: () => ipcRenderer.invoke(IPC.workspaceOpenInVsCode),
  exportSession: (id, format) => ipcRenderer.invoke(IPC.sessionsExport, { id, format }),
  saveExportFile: (defaultName, content) =>
    ipcRenderer.invoke(IPC.exportSave, { defaultName, content }),
  clearHistory: () => ipcRenderer.invoke(IPC.historyClear),
  listAudit: (limit) => ipcRenderer.invoke(IPC.auditList, { limit }),
  createCheckpoint: () => ipcRenderer.invoke(IPC.checkpointCreate),
  onAgentEvent: subscribe<AgentEventPush>(IPC.agentEvent),
  onAgentDone: subscribe<AgentDonePush>(IPC.agentDone),
  onApprovalRequest: subscribe<ApprovalRequestPush>(IPC.approvalRequest),
};

contextBridge.exposeInMainWorld("forge", api);
