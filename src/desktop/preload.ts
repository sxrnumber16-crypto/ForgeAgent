import { contextBridge, ipcRenderer } from "electron";
import {
  IPC,
  type AgentDonePush,
  type AgentEventPush,
  type ApprovalRequestPush,
  type ForgeApi,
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
  workspaceInfo: () => ipcRenderer.invoke(IPC.workspaceInfo),
  listFiles: (relPath) => ipcRenderer.invoke(IPC.filesList, { relPath }),
  readFile: (relPath) => ipcRenderer.invoke(IPC.filesRead, { relPath }),
  gitStatus: () => ipcRenderer.invoke(IPC.gitStatus),
  gitDiff: () => ipcRenderer.invoke(IPC.gitDiff),
  runAgent: (task) => ipcRenderer.invoke(IPC.agentRun, { task }),
  cancelAgent: (runId) => ipcRenderer.invoke(IPC.agentCancel, { runId }),
  respondApproval: (approvalId, approved) =>
    ipcRenderer.invoke(IPC.approvalRespond, { approvalId, approved }),
  testProvider: () => ipcRenderer.invoke(IPC.providerTest),
  getSettings: () => ipcRenderer.invoke(IPC.settingsGet),
  setSettings: (patch) => ipcRenderer.invoke(IPC.settingsSet, patch),
  setSessionApiKey: (apiKey) => ipcRenderer.invoke(IPC.providerSetSessionApiKey, { apiKey }),
  listSessions: () => ipcRenderer.invoke(IPC.sessionsList),
  getSession: (id) => ipcRenderer.invoke(IPC.sessionsGet, { id }),
  clearHistory: () => ipcRenderer.invoke(IPC.historyClear),
  listAudit: (limit) => ipcRenderer.invoke(IPC.auditList, { limit }),
  createCheckpoint: () => ipcRenderer.invoke(IPC.checkpointCreate),
  onAgentEvent: subscribe<AgentEventPush>(IPC.agentEvent),
  onAgentDone: subscribe<AgentDonePush>(IPC.agentDone),
  onApprovalRequest: subscribe<ApprovalRequestPush>(IPC.approvalRequest),
};

contextBridge.exposeInMainWorld("forge", api);
