import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ApprovalRequestPush,
  IpcAgentResult,
  IpcAuditEvent,
  IpcGitStatus,
  IpcSessionInfo,
  SessionDetail,
  SettingsView,
  WorkspaceInfo,
} from "../shared/ipc-types";
import { ActivityPanel, type ActivityItem } from "./ActivityPanel";
import { ApprovalCard } from "./ApprovalCard";
import { DiffView } from "./DiffView";
import { HistoryPanel } from "./HistoryPanel";
import { SettingsPanel } from "./SettingsPanel";
import { Sidebar, type TreeState } from "./Sidebar";

interface ChatItem {
  id: number;
  kind: "user" | "agent" | "error";
  text: string;
}

interface DiffBlock {
  id: number;
  title: string;
  diff: string;
}

interface Preview {
  path: string;
  status: "loading" | "ok" | "error";
  content?: string;
  truncated?: boolean;
  error?: string;
}

type RightTab = "activity" | "diff" | "history" | "settings";

let nextId = 1;
const nid = (): number => nextId++;

function parseJson(detail: string | undefined): unknown {
  if (!detail) return undefined;
  try {
    return JSON.parse(detail) as unknown;
  } catch {
    return undefined;
  }
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : undefined;
}

export function App() {
  // Read the bridge at render time (not module scope) so tests can install
  // a fake window.forge before mounting.
  const forge = window.forge;
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  const [tree, setTree] = useState<TreeState>({
    dirs: {},
    expanded: new Set(),
    loading: new Set(),
  });
  const [git, setGit] = useState<IpcGitStatus | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [chat, setChat] = useState<ChatItem[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [diffs, setDiffs] = useState<DiffBlock[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequestPush[]>([]);
  const [running, setRunning] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<IpcAgentResult | null>(null);
  const [task, setTask] = useState("");
  const [audit, setAudit] = useState<IpcAuditEvent[]>([]);
  const [sessions, setSessions] = useState<IpcSessionInfo[]>([]);
  const [sessionDetail, setSessionDetail] = useState<SessionDetail | null>(null);
  const [rightTab, setRightTab] = useState<RightTab>("activity");
  const [notice, setNotice] = useState<string | null>(null);
  const runningRef = useRef<string | null>(null);
  runningRef.current = running;

  const pushActivity = useCallback((item: Omit<ActivityItem, "id">) => {
    setActivity((prev) => [...prev.slice(-199), { ...item, id: nid() }]);
  }, []);

  const pushChat = useCallback((kind: ChatItem["kind"], text: string) => {
    setChat((prev) => [...prev, { id: nid(), kind, text }]);
  }, []);

  // ---- data loaders ----------------------------------------------------

  const refreshGit = useCallback(async () => {
    const res = await forge.gitStatus();
    if (res.ok) setGit(res.data);
  }, []);

  const refreshAudit = useCallback(async () => {
    const res = await forge.listAudit(100);
    if (res.ok) setAudit(res.data);
  }, []);

  const refreshSessions = useCallback(async () => {
    const res = await forge.listSessions();
    if (res.ok) setSessions(res.data);
  }, []);

  const loadDir = useCallback(async (relPath: string) => {
    setTree((prev) => ({ ...prev, loading: new Set(prev.loading).add(relPath) }));
    const res = await forge.listFiles(relPath);
    setTree((prev) => {
      const loading = new Set(prev.loading);
      loading.delete(relPath);
      return {
        ...prev,
        loading,
        dirs: res.ok ? { ...prev.dirs, [relPath]: res.data.entries } : prev.dirs,
      };
    });
  }, []);

  const openWorkspaceInfo = useCallback(
    async (info: WorkspaceInfo) => {
      setWorkspace(info);
      setTree({ dirs: {}, expanded: new Set(), loading: new Set() });
      setPreview(null);
      setGit(null);
      await loadDir("");
      await refreshGit();
      await refreshSessions();
    },
    [loadDir, refreshGit, refreshSessions],
  );

  // ---- initial load ------------------------------------------------------

  useEffect(() => {
    void (async () => {
      const s = await forge.getSettings();
      if (s.ok) setSettings(s.data);
      const w = await forge.workspaceInfo();
      if (w.ok && w.data) await openWorkspaceInfo(w.data);
      await refreshAudit();
      await refreshSessions();
    })();
  }, [openWorkspaceInfo, refreshAudit, refreshSessions]);

  useEffect(() => {
    if (settings) document.documentElement.dataset["theme"] = settings.theme;
  }, [settings]);

  // ---- push subscriptions --------------------------------------------------

  useEffect(() => {
    const offEvent = forge.onAgentEvent(({ runId, event }) => {
      if (runningRef.current !== null && runId !== runningRef.current) return;
      if (event.type === "tool_call") {
        let title = `${event.name ?? "tool"} …`;
        let detail: string | undefined;
        const args = asRecord(parseJson(event.detail));
        if (event.name === "run_command" && args) {
          const cmdArgs = Array.isArray(args["args"]) ? (args["args"] as unknown[]) : [];
          title =
            `run_command: ${String(args["command"] ?? "")} ${cmdArgs.map(String).join(" ")}`.trim();
        } else if (args && typeof args["path"] === "string") {
          title = `${event.name ?? "tool"}: ${args["path"]}`;
        }
        pushActivity({ kind: "tool_call", title, ...(detail ? { detail } : {}) });
      } else if (event.type === "tool_result") {
        const parsed = asRecord(parseJson(event.detail));
        const data = asRecord(parsed?.["data"]);
        const error = asRecord(parsed?.["error"]);
        let detail: string | undefined;
        if (event.name === "run_command" && data) {
          const out = typeof data["stdout"] === "string" ? data["stdout"] : "";
          const errText = typeof data["stderr"] === "string" ? data["stderr"] : "";
          detail =
            `exit ${data["exitCode"] === null || data["exitCode"] === undefined ? "killed" : String(data["exitCode"])}` +
            (data["timedOut"] ? " (timed out)" : "") +
            (out ? `\nstdout:\n${out.slice(0, 800)}` : "") +
            (errText ? `\nstderr:\n${errText.slice(0, 800)}` : "");
        } else if (error) {
          detail = `${String(error["code"] ?? "ERROR")}: ${String(error["message"] ?? "")}`;
        }
        pushActivity({
          kind: "tool_result",
          title: `${event.name ?? "tool"} → ${event.ok ? "ok" : "failed"}`,
          ...(event.ok !== undefined ? { ok: event.ok } : {}),
          ...(detail ? { detail } : {}),
        });
        if (
          (event.name === "show_diff" || event.name === "propose_file_edit") &&
          data &&
          typeof data["diff"] === "string" &&
          data["diff"] !== ""
        ) {
          setDiffs((prev) => [
            ...prev.slice(-19),
            {
              id: nid(),
              title: `${event.name}: ${typeof data["path"] === "string" ? data["path"] : ""}`,
              diff: data["diff"] as string,
            },
          ]);
        }
      } else if (event.type === "final") {
        if (event.message) pushChat("agent", event.message);
      } else if (event.type === "provider_error") {
        pushChat("error", `Provider error: ${event.message ?? "unknown error"}`);
        pushActivity({ kind: "info", title: `Provider error: ${event.message ?? ""}`, ok: false });
      }
    });

    const offDone = forge.onAgentDone(({ result }) => {
      setRunning(null);
      setLastResult(result);
      pushActivity({
        kind: "info",
        title: `Run finished (${result.stopReason}) — checks: ${result.checks.status}`,
        ok: result.stopReason === "final",
      });
      void refreshGit();
      void refreshAudit();
      void refreshSessions();
    });

    const offApproval = forge.onApprovalRequest((req) => {
      setApprovals((prev) => [...prev.filter((a) => a.approvalId !== req.approvalId), req]);
      pushActivity({ kind: "approval", title: `Approval requested: ${req.summary}` });
    });

    return () => {
      offEvent();
      offDone();
      offApproval();
    };
  }, [pushActivity, pushChat, refreshGit, refreshAudit, refreshSessions]);

  // ---- actions -------------------------------------------------------------

  const handlePickWorkspace = async () => {
    const res = await forge.pickWorkspace();
    if (!res.ok) {
      setNotice(`Could not open workspace: ${res.error.message}`);
      return;
    }
    if (res.data) await openWorkspaceInfo(res.data);
  };

  const handleToggleDir = (path: string) => {
    setTree((prev) => {
      const expanded = new Set(prev.expanded);
      if (expanded.has(path)) expanded.delete(path);
      else expanded.add(path);
      return { ...prev, expanded };
    });
    if (!tree.dirs[path]) void loadDir(path);
  };

  const handleSelectFile = async (path: string) => {
    setPreview({ path, status: "loading" });
    const res = await forge.readFile(path);
    if (res.ok) {
      setPreview({
        path,
        status: "ok",
        content: res.data.content,
        truncated: res.data.truncated,
      });
    } else {
      setPreview({ path, status: "error", error: `${res.error.code}: ${res.error.message}` });
    }
  };

  const handleSend = async () => {
    const text = task.trim();
    if (!text || running) return;
    if (!workspace) {
      setNotice("Open a workspace folder before sending a task.");
      return;
    }
    setTask("");
    setLastResult(null);
    pushChat("user", text);
    const res = await forge.runAgent(text);
    if (!res.ok) {
      pushChat("error", `Could not start the run: ${res.error.message}`);
      return;
    }
    setRunning(res.data.runId);
  };

  const handleStop = async () => {
    if (!running) return;
    await forge.cancelAgent(running);
    pushActivity({ kind: "info", title: "Cancellation requested by the user." });
  };

  const handleApproval = async (approvalId: string, approved: boolean) => {
    const req = approvals.find((a) => a.approvalId === approvalId);
    const res = await forge.respondApproval(approvalId, approved);
    setApprovals((prev) => prev.filter((a) => a.approvalId !== approvalId));
    pushActivity({
      kind: "approval",
      title: `${approved ? "Approved" : "Rejected"}: ${req?.summary ?? approvalId}${res.ok ? "" : " (already resolved)"}`,
      ok: approved,
    });
  };

  const handleCheckpoint = async () => {
    setNotice("Checkpoint requested — approve it in the approval card to create it.");
    const res = await forge.createCheckpoint();
    if (res.ok) {
      setNotice(
        res.data.kind === "git"
          ? `Checkpoint created: ${res.data.ref} (${res.data.fileCount} files).`
          : `Backup checkpoint created at ${res.data.location} (${res.data.fileCount} files).`,
      );
      pushActivity({ kind: "info", title: `Checkpoint created (${res.data.kind})`, ok: true });
    } else {
      setNotice(`Checkpoint not created: ${res.error.message}`);
      pushActivity({ kind: "info", title: `Checkpoint failed: ${res.error.message}`, ok: false });
    }
    void refreshGit();
    void refreshAudit();
  };

  const handleSaveSettings = async (patch: {
    "provider.baseUrl"?: string;
    "provider.model"?: string;
  }): Promise<string | null> => {
    const res = await forge.setSettings(patch);
    if (!res.ok) return res.error.message;
    setSettings(res.data);
    return null;
  };

  const handleSetApiKey = async (apiKey: string | null): Promise<string | null> => {
    const res = await forge.setSessionApiKey(apiKey);
    if (!res.ok) return res.error.message;
    const s = await forge.getSettings();
    if (s.ok) setSettings(s.data);
    return null;
  };

  const handleTheme = async (theme: "dark" | "light") => {
    const res = await forge.setSettings({ "ui.theme": theme });
    if (res.ok) setSettings(res.data);
  };

  const handleSelectSession = async (id: string) => {
    const res = await forge.getSession(id);
    if (res.ok) setSessionDetail(res.data);
  };

  const handleClearHistory = async () => {
    const res = await forge.clearHistory();
    if (res.ok) {
      setSessionDetail(null);
      setNotice(
        `History cleared: ${res.data.sessions} session(s), ${res.data.auditEvents} audit event(s) removed.`,
      );
      await refreshSessions();
      await refreshAudit();
    }
  };

  const handleShowGitDiff = async () => {
    const res = await forge.gitDiff();
    if (res.ok) {
      if (res.data.isRepo && res.data.diff) {
        setDiffs((prev) => [
          ...prev.slice(-19),
          { id: nid(), title: "git diff (working tree)", diff: res.data.diff as string },
        ]);
        setRightTab("diff");
      } else {
        setNotice(res.data.isRepo ? "Working tree is clean — no diff." : "Not a git repository.");
      }
    } else {
      setNotice(`git diff failed: ${res.error.message}`);
    }
  };

  // ---- render ---------------------------------------------------------------

  return (
    <div className="app">
      <header className="app-header">
        <h1>ForgeAgent</h1>
        <span className="ws-name" title={workspace?.root ?? ""}>
          {workspace ? `${workspace.name} — ${workspace.root}` : "No workspace open"}
        </span>
        <span className="spacer" />
        {settings ? (
          <span className="small muted">
            {settings.model || "(no model set)"} · {settings.isLocal ? "LOCAL" : "REMOTE"}
          </span>
        ) : null}
        <div className="theme-toggle" role="group" aria-label="Theme">
          <span>Theme</span>
          <button
            type="button"
            aria-pressed={settings?.theme === "dark"}
            onClick={() => void handleTheme("dark")}
          >
            Dark
          </button>
          <button
            type="button"
            aria-pressed={settings?.theme === "light"}
            onClick={() => void handleTheme("light")}
          >
            Light
          </button>
        </div>
      </header>

      <div className="main-grid">
        <Sidebar
          workspace={workspace}
          tree={tree}
          git={git}
          selectedPath={preview?.path ?? null}
          onPickWorkspace={() => void handlePickWorkspace()}
          onToggleDir={handleToggleDir}
          onSelectFile={(p) => void handleSelectFile(p)}
          onRefresh={() => {
            void loadDir("");
            void refreshGit();
          }}
          onCheckpoint={() => void handleCheckpoint()}
        />

        <section className="center" aria-label="Conversation">
          {preview ? (
            <div className="preview">
              <header>
                <strong className="mono small">{preview.path}</strong>
                {preview.truncated ? <span className="badge warn">truncated</span> : null}
                <span className="spacer" style={{ flex: 1 }} />
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  aria-label="Close file preview"
                >
                  Close
                </button>
              </header>
              {preview.status === "loading" ? (
                <div className="empty">Loading file…</div>
              ) : preview.status === "error" ? (
                <div className="empty error-text">{preview.error}</div>
              ) : (
                <pre>{preview.content}</pre>
              )}
            </div>
          ) : null}

          {approvals.map((req) => (
            <div key={req.approvalId} style={{ paddingTop: 10 }}>
              <ApprovalCard request={req} onRespond={(id, ok) => void handleApproval(id, ok)} />
            </div>
          ))}

          <div className="conversation" aria-label="Conversation history" role="log">
            {chat.length === 0 ? (
              <div className="empty">
                {workspace
                  ? "No messages yet. Describe a task below and the agent will work in this workspace — every edit and command will ask for your approval first."
                  : "Open a workspace folder, then describe a task."}
              </div>
            ) : (
              chat.map((item) => (
                <div key={item.id} className={`chat-item ${item.kind}`}>
                  <div className="who">
                    {item.kind === "user" ? "You" : item.kind === "agent" ? "ForgeAgent" : "Error"}
                  </div>
                  {item.text}
                </div>
              ))
            )}
          </div>

          {lastResult ? (
            <div className="checks-line" aria-label="Run checks summary">
              Checks:{" "}
              <span
                className={
                  lastResult.checks.status === "passed"
                    ? "ok-text"
                    : lastResult.checks.status === "failed"
                      ? "error-text"
                      : "muted"
                }
              >
                {lastResult.checks.status}
              </span>{" "}
              · attempts: {lastResult.checks.attempts}
              {lastResult.checks.lastCommand
                ? ` · last: ${lastResult.checks.lastCommand} (exit ${lastResult.checks.lastExitCode ?? "none"})`
                : ""}{" "}
              · stop: {lastResult.stopReason} · iterations: {lastResult.iterations}
            </div>
          ) : null}

          {notice ? (
            <div className="checks-line" role="status">
              {notice}{" "}
              <button
                type="button"
                className="ghost"
                onClick={() => setNotice(null)}
                aria-label="Dismiss notice"
              >
                ×
              </button>
            </div>
          ) : null}

          <div className="composer">
            <label htmlFor="task-input" className="muted" style={{ margin: 0 }}>
              Task
            </label>
            <textarea
              id="task-input"
              rows={2}
              value={task}
              onChange={(e) => setTask(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                workspace
                  ? "Describe a task… (Enter to send, Shift+Enter for a new line)"
                  : "Open a workspace folder first"
              }
              disabled={!workspace}
            />
            {running ? (
              <button type="button" className="danger" onClick={() => void handleStop()}>
                Stop
              </button>
            ) : (
              <button
                type="button"
                className="primary"
                onClick={() => void handleSend()}
                disabled={!workspace || task.trim() === ""}
              >
                Send
              </button>
            )}
          </div>
        </section>

        <section className="right-panel" aria-label="Details panel">
          <div className="panel-tabs" role="tablist" aria-label="Detail panels">
            {(
              [
                ["activity", "Activity"],
                ["diff", "Diff"],
                ["history", "History"],
                ["settings", "Settings"],
              ] as Array<[RightTab, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={rightTab === key}
                onClick={() => setRightTab(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="panel-body">
            {rightTab === "activity" ? (
              <ActivityPanel
                activity={activity}
                audit={audit}
                onRefreshAudit={() => void refreshAudit()}
              />
            ) : null}
            {rightTab === "diff" ? (
              <div>
                <div className="row">
                  <h2 className="section-title" style={{ margin: 0, flex: 1 }}>
                    Diffs
                  </h2>
                  <button
                    type="button"
                    onClick={() => void handleShowGitDiff()}
                    disabled={!workspace}
                  >
                    Show git diff
                  </button>
                </div>
                {diffs.length === 0 ? (
                  <div className="empty">
                    No diffs yet. Proposed edits, show_diff results, and the git working-tree diff
                    will appear here. Edits themselves are accepted or rejected on the approval card
                    shown in the conversation column.
                  </div>
                ) : (
                  diffs.map((d) => (
                    <div key={d.id}>
                      <div className="small muted">{d.title}</div>
                      <DiffView diff={d.diff} />
                    </div>
                  ))
                )}
              </div>
            ) : null}
            {rightTab === "history" ? (
              <HistoryPanel
                sessions={sessions}
                detail={sessionDetail}
                onSelect={(id) => void handleSelectSession(id)}
                onClear={() => void handleClearHistory()}
                onRefresh={() => void refreshSessions()}
              />
            ) : null}
            {rightTab === "settings" ? (
              settings ? (
                <SettingsPanel
                  settings={settings}
                  onSave={handleSaveSettings}
                  onSetApiKey={handleSetApiKey}
                  onTest={() => forge.testProvider()}
                />
              ) : (
                <div className="empty">Loading settings…</div>
              )
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}
