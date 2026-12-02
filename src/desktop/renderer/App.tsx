import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AppInfo,
  ApprovalRequestPush,
  IpcAgentResult,
  IpcAuditEvent,
  IpcGitStatus,
  IpcSessionInfo,
  RecentWorkspace,
  SessionDetail,
  SettingsPatch,
  SettingsView,
  ThemeName,
  WorkspaceInfo,
} from "../shared/ipc-types";
import { ActivityPanel, type ActivityItem } from "./ActivityPanel";
import { ApprovalCard } from "./ApprovalCard";
import { DiffView } from "./DiffView";
import { HistoryPanel } from "./HistoryPanel";
import {
  fileIcon,
  IconAlert,
  IconChevronDown,
  IconClock,
  IconFolder,
  IconGear,
  IconGitCompare,
  IconHome,
  IconMessage,
  IconMonitor,
  IconMoon,
  IconSend,
  IconStop,
  IconSun,
  IconZap,
  LogoMark,
} from "./icons";
import { Home } from "./Home";
import { SettingsScreen, type SettingsPageName } from "./SettingsScreen";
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

type RightTab = "activity" | "review" | "history";
type AppView = "home" | "workspace" | "settings";

/** Porcelain XY status → the single letter shown in the Review list. */
function statusLetter(status: string): { letter: string; cls: string } {
  if (status.includes("D")) return { letter: "D", cls: "del" };
  if (status.includes("A") || status.includes("?")) return { letter: "A", cls: "add" };
  if (status.includes("R")) return { letter: "R", cls: "ren" };
  if (status.includes("M")) return { letter: "M", cls: "mod" };
  return { letter: status.trim() || "•", cls: "mod" };
}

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
  const [pickerOpen, setPickerOpen] = useState(false);
  const [audit, setAudit] = useState<IpcAuditEvent[]>([]);
  const [sessions, setSessions] = useState<IpcSessionInfo[]>([]);
  const [sessionDetail, setSessionDetail] = useState<SessionDetail | null>(null);
  const [rightTab, setRightTab] = useState<RightTab>("activity");
  const [notice, setNotice] = useState<string | null>(null);
  const [view, setView] = useState<AppView>("home");
  const [settingsReturn, setSettingsReturn] = useState<"home" | "workspace">("home");
  const [settingsPage, setSettingsPage] = useState<SettingsPageName>("general");
  const [recents, setRecents] = useState<RecentWorkspace[]>([]);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [osDark, setOsDark] = useState<boolean>(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
      : true,
  );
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

  const refreshRecents = useCallback(async () => {
    const res = await forge.listRecents();
    if (res.ok) setRecents(res.data);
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
      setView("workspace");
      setTree({ dirs: {}, expanded: new Set(), loading: new Set() });
      setPreview(null);
      setGit(null);
      await loadDir("");
      await refreshGit();
      await refreshSessions();
      await refreshRecents();
    },
    [loadDir, refreshGit, refreshSessions, refreshRecents],
  );

  // ---- initial load ------------------------------------------------------

  useEffect(() => {
    void (async () => {
      const s = await forge.getSettings();
      if (s.ok) setSettings(s.data);
      const r = await forge.listRecents();
      if (r.ok) setRecents(r.data);
      const ai = await forge.appInfo();
      if (ai.ok) setAppInfo(ai.data);
      const w = await forge.workspaceInfo();
      if (w.ok && w.data) await openWorkspaceInfo(w.data);
      await refreshAudit();
      await refreshSessions();
    })();
  }, [openWorkspaceInfo, refreshAudit, refreshSessions]);

  // Effective theme: the persisted setting may be "system", in which case
  // the OS preference decides (and is followed live). data-theme only ever
  // carries the resolved "dark" | "light" the stylesheet defines.
  const themeSetting: ThemeName = settings?.theme ?? "dark";
  const effectiveTheme: "dark" | "light" =
    themeSetting === "system" ? (osDark ? "dark" : "light") : themeSetting;

  useEffect(() => {
    document.documentElement.dataset["theme"] = effectiveTheme;
  }, [effectiveTheme]);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setOsDark(mq.matches);
    onChange();
    if (typeof mq.addEventListener === "function") mq.addEventListener("change", onChange);
    return () => {
      if (typeof mq.removeEventListener === "function") mq.removeEventListener("change", onChange);
    };
  }, []);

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

  /** Home project/session rows: open a known folder without the dialog. */
  const handleOpenProject = async (root: string) => {
    const res = await forge.openWorkspacePath(root);
    if (!res.ok) {
      setNotice(`Could not open ${root}: ${res.error.message}`);
      return;
    }
    await openWorkspaceInfo(res.data);
  };

  const openSettings = (page: SettingsPageName) => {
    setSettingsPage(page);
    setView((current) => {
      if (current !== "settings") setSettingsReturn(current);
      return "settings";
    });
  };

  const closeSettings = () => {
    setView(settingsReturn === "workspace" && workspace ? "workspace" : "home");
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
    const res = await forge.runAgent(text, settings?.effort ?? "auto");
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

  // Keyboard shortcuts — exactly the set listed on the Shortcuts settings
  // page. No dependency array: the handler is re-registered each render so
  // it always sees fresh state (view, running) without ref plumbing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && (e.key === "o" || e.key === "O")) {
        e.preventDefault();
        void handlePickWorkspace();
      } else if (mod && e.key === ",") {
        e.preventDefault();
        openSettings("general");
      } else if (mod && e.key === "4") {
        e.preventDefault();
        openSettings("general");
      } else if (mod && e.key === "1" && view === "workspace") {
        setRightTab("activity");
      } else if (mod && e.key === "2" && view === "workspace") {
        setRightTab("review");
      } else if (mod && e.key === "3" && view === "workspace") {
        setRightTab("history");
      } else if (e.key === "Escape" && running) {
        void handleStop();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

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

  const handleSaveSettings = async (patch: SettingsPatch): Promise<string | null> => {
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

  const handleTheme = async (theme: ThemeName) => {
    const res = await forge.setSettings({ "ui.theme": theme });
    if (res.ok) setSettings(res.data);
  };

  const handleSelectSession = async (id: string) => {
    const res = await forge.getSession(id);
    if (res.ok) setSessionDetail(res.data);
  };

  const handleClearHistory = async (): Promise<string> => {
    const res = await forge.clearHistory();
    if (res.ok) {
      setSessionDetail(null);
      const message = `History cleared: ${res.data.sessions} session(s), ${res.data.auditEvents} audit event(s) removed.`;
      setNotice(message);
      await refreshSessions();
      await refreshAudit();
      return message;
    }
    return `Could not clear history: ${res.error.message}`;
  };

  const handleShowGitDiff = async () => {
    const res = await forge.gitDiff();
    if (res.ok) {
      if (res.data.isRepo && res.data.diff) {
        setDiffs((prev) => [
          ...prev.slice(-19),
          { id: nid(), title: "git diff (working tree)", diff: res.data.diff as string },
        ]);
        setRightTab("review");
      } else {
        setNotice(res.data.isRepo ? "Working tree is clean — no diff." : "Not a git repository.");
      }
    } else {
      setNotice(`git diff failed: ${res.error.message}`);
    }
  };

  /** Review panel: clicking a changed file loads that file's diff below. */
  const handleReviewFile = async (path: string) => {
    const res = await forge.gitDiff(path);
    if (res.ok) {
      if (res.data.isRepo && res.data.diff) {
        setDiffs((prev) => [
          ...prev.slice(-19),
          { id: nid(), title: `git diff — ${path}`, diff: res.data.diff as string },
        ]);
        setRightTab("review");
      } else {
        setNotice(`No git diff for ${path} — new (untracked) files have no diff yet.`);
      }
    } else {
      setNotice(`git diff failed: ${res.error.message}`);
    }
  };

  // ---- render ---------------------------------------------------------------

  return (
    <div className="app">
      <header className="app-header">
        <div className="brand">
          <LogoMark size={28} />
          <h1>ForgeAgent</h1>
        </div>
        {view === "workspace" ? (
          <span className="ws-pill" title={workspace?.root ?? ""}>
            <IconFolder size={13} />
            {workspace ? `${workspace.name} — ${workspace.root}` : "No workspace open"}
          </span>
        ) : null}
        <span className="spacer" />
        {view === "workspace" && settings ? (
          <span className="model-pill">
            <span className={`dot${settings.isLocal ? "" : " remote"}`} />
            <span>{settings.model || "(no model set)"}</span>
            <span className={`chip${settings.isLocal ? "" : " remote"}`}>
              {settings.isLocal ? "LOCAL" : "REMOTE"}
            </span>
          </span>
        ) : null}
        <div className="theme-toggle" role="group" aria-label="Theme">
          <span>Theme</span>
          <button
            type="button"
            aria-pressed={settings?.theme === "dark"}
            onClick={() => void handleTheme("dark")}
          >
            <IconMoon size={13} />
            Dark
          </button>
          <button
            type="button"
            aria-pressed={settings?.theme === "light"}
            onClick={() => void handleTheme("light")}
          >
            <IconSun size={13} />
            Light
          </button>
          <button
            type="button"
            aria-pressed={settings?.theme === "system"}
            onClick={() => void handleTheme("system")}
          >
            <IconMonitor size={13} />
            System
          </button>
        </div>
        {view !== "home" ? (
          <button
            type="button"
            className="icon-btn"
            aria-label="Go to home"
            title="Home"
            onClick={() => setView("home")}
          >
            <IconHome size={16} />
          </button>
        ) : null}
        <button
          type="button"
          className="icon-btn"
          aria-label="Open settings"
          title="Settings"
          onClick={() => openSettings("general")}
        >
          <IconGear size={16} />
        </button>
      </header>

      {notice && view !== "workspace" ? (
        <div className="notice" role="status">
          <span>{notice}</span>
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

      {view === "settings" ? (
        settings ? (
          <SettingsScreen
            settings={settings}
            appInfo={appInfo}
            page={settingsPage}
            onPage={setSettingsPage}
            onBack={closeSettings}
            onSave={handleSaveSettings}
            onSetApiKey={handleSetApiKey}
            onTest={() => forge.testProvider()}
            onScanProfile={(url) => forge.scanProfile(url)}
            onListSkills={() => forge.listSkills()}
            onClearHistory={handleClearHistory}
          />
        ) : (
          <div className="empty">Loading settings…</div>
        )
      ) : view === "home" ? (
        <Home
          recents={recents}
          sessions={sessions}
          onOpenFolder={() => void handlePickWorkspace()}
          onOpenProject={(root) => void handleOpenProject(root)}
          onOpenSettings={() => openSettings("general")}
        />
      ) : (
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
                  {(() => {
                    const { Icon, cls } = fileIcon(preview.path.split("/").pop() ?? preview.path);
                    return (
                      <span className={`file-icon ${cls}`}>
                        <Icon size={15} />
                      </span>
                    );
                  })()}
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

            <div className="conversation" aria-label="Conversation history" role="log">
              {chat.length === 0 ? (
                <div className="empty">
                  <span className="empty-icon">
                    <IconMessage size={28} />
                  </span>
                  {workspace
                    ? "No messages yet. Describe a task below and the agent will work in this workspace — edits and ordinary commands run directly here; installs, publishing, and anything outside the workspace ask for your approval first."
                    : "Open a workspace folder, then describe a task."}
                </div>
              ) : (
                chat.map((item) => (
                  <div key={item.id} className={`chat-item ${item.kind}`}>
                    <div className="who">
                      {item.kind === "error" ? <IconAlert size={13} /> : null}
                      {item.kind === "user"
                        ? "You"
                        : item.kind === "agent"
                          ? "ForgeAgent"
                          : "Error"}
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

            {approvals.length > 0 ? (
              <div className="approval-area" aria-label="Pending approvals">
                {approvals.map((req) => (
                  <ApprovalCard
                    key={req.approvalId}
                    request={req}
                    onRespond={(id, ok) => void handleApproval(id, ok)}
                  />
                ))}
              </div>
            ) : null}

            <div className="composer">
              <div className="composer-main">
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
                    <IconStop size={14} />
                    Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    className="primary"
                    onClick={() => void handleSend()}
                    disabled={!workspace || task.trim() === ""}
                  >
                    <IconSend size={14} />
                    Send
                  </button>
                )}
              </div>
              <div className="composer-bottom">
                <button
                  type="button"
                  className="model-chip"
                  onClick={() => {
                    if (!settings || settings.profiles.length === 0) {
                      openSettings("models");
                      return;
                    }
                    setPickerOpen((v) => !v);
                  }}
                  aria-label="Change model"
                  aria-haspopup="menu"
                  aria-expanded={pickerOpen}
                  title="Change model — applies from your next message"
                >
                  <span className={`dot${settings?.isLocal ? "" : " remote"}`} aria-hidden />
                  <span className="model-chip-name">{settings?.model || "(no model set)"}</span>
                  <IconChevronDown size={13} />
                </button>
                <select
                  className="effort-select"
                  aria-label="Reasoning effort"
                  title="Reasoning effort. Only some models/servers use this; others ignore it."
                  value={settings?.effort ?? "auto"}
                  onChange={(e) => {
                    void handleSaveSettings({ "ui.effort": e.target.value });
                  }}
                >
                  <option value="auto">Effort: Auto</option>
                  <option value="low">Effort: Low</option>
                  <option value="medium">Effort: Medium</option>
                  <option value="high">Effort: High</option>
                </select>
                <span className="spacer" />
                <span className="muted small">Enter to send · Shift+Enter for a new line</span>
              </div>
              {pickerOpen && settings ? (
                <div className="model-picker" role="menu" aria-label="Pick a model">
                  {settings.profiles.map((p) => {
                    const enabled = p.models.filter((m) => m.enabled);
                    return (
                      <div key={p.id}>
                        <div className="model-picker-group">{p.name}</div>
                        {enabled.length === 0 ? (
                          <div className="muted small" style={{ padding: "2px 8px 6px" }}>
                            No enabled models — rescan or enable some under Settings → Models.
                          </div>
                        ) : (
                          enabled.map((m) => {
                            const isCurrent =
                              settings.activeProfileId === p.id && settings.model === m.id;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                role="menuitemradio"
                                aria-checked={isCurrent}
                                className="model-picker-item"
                                onClick={() => {
                                  setPickerOpen(false);
                                  void handleSaveSettings({
                                    "provider.activeProfileId": p.id,
                                    "provider.model": m.id,
                                  });
                                }}
                              >
                                <span className="mono">{m.id}</span>
                                <span className="spacer" />
                                {isCurrent ? <span className="badge ok">Current</span> : null}
                              </button>
                            );
                          })
                        )}
                      </div>
                    );
                  })}
                  <div className="model-picker-foot muted small">
                    Applies from your next message. Only some models/servers use the effort setting;
                    others ignore it.
                  </div>
                </div>
              ) : null}
            </div>
          </section>

          <section className="right-panel" aria-label="Details panel">
            <div className="panel-tabs" role="tablist" aria-label="Detail panels">
              {(
                [
                  ["activity", "Activity", <IconZap key="i" size={14} />],
                  ["review", "Review", <IconGitCompare key="i" size={14} />],
                  ["history", "History", <IconClock key="i" size={14} />],
                ] as Array<[RightTab, string, React.ReactNode]>
              ).map(([key, label, icon]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={rightTab === key}
                  onClick={() => setRightTab(key)}
                >
                  {icon}
                  {label}
                </button>
              ))}
              <button
                type="button"
                className="tab-settings-btn"
                onClick={() => openSettings("general")}
              >
                <IconGear size={14} />
                Settings
              </button>
            </div>
            <div className="panel-body">
              {rightTab === "activity" ? (
                <ActivityPanel
                  activity={activity}
                  audit={audit}
                  onRefreshAudit={() => void refreshAudit()}
                />
              ) : null}
              {rightTab === "review" ? (
                <div>
                  <div className="row">
                    <h2 className="section-title" style={{ margin: 0, flex: 1 }}>
                      Review
                    </h2>
                    <button
                      type="button"
                      onClick={() => void handleShowGitDiff()}
                      disabled={!workspace}
                    >
                      Show git diff
                    </button>
                  </div>
                  {git === null ? (
                    <div className="empty">Loading git status…</div>
                  ) : !git.isRepo ? (
                    <div className="empty">Not a git repository — no changes to review.</div>
                  ) : git.entries.length === 0 ? (
                    <div className="empty">No tracked changes — the working tree is clean.</div>
                  ) : (
                    <div className="review-files">
                      {git.entries.map((entry) => {
                        const s = statusLetter(entry.status);
                        return (
                          <button
                            key={entry.path}
                            type="button"
                            className="review-file"
                            onClick={() => void handleReviewFile(entry.path)}
                            aria-label={`Show diff for ${entry.path}`}
                          >
                            <span className={`status-letter ${s.cls}`}>{s.letter}</span>
                            <span className="path mono">{entry.path}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {diffs.length === 0 ? (
                    <div className="empty">
                      <span className="empty-icon">
                        <IconGitCompare size={26} />
                      </span>
                      No diffs yet. Proposed and applied edits, show_diff results, and the git
                      working-tree diff will appear here. Under the smart approval policy,
                      in-workspace edits apply directly; the diffs stay here for review.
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
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
