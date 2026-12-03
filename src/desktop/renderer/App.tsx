import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AgentMode,
  AppInfo,
  ApprovalRequestPush,
  IpcAgentResult,
  IpcAuditEvent,
  IpcContextInfo,
  IpcDiagnosticsState,
  IpcGitStatus,
  IpcSessionInfo,
  IpcSlashCommand,
  QuestionRequestPush,
  RecentWorkspace,
  RunAttachmentInput,
  SessionDetail,
  SettingsPatch,
  SettingsView,
  ThemeName,
  UndoState,
  WorkspaceInfo,
} from "../shared/ipc-types";
import { ActivityPanel, type ActivityItem } from "./ActivityPanel";
import { ApprovalCard } from "./ApprovalCard";
import { PlanCard, type PlanItemView } from "./PlanCard";
import { QuestionCard } from "./QuestionCard";
import { DiffView } from "./DiffView";
import { HistoryPanel } from "./HistoryPanel";
import {
  fileIcon,
  IconAlert,
  IconChevronDown,
  IconClock,
  IconFolder,
  IconGear,
  IconGitBranch,
  IconGitCompare,
  IconHome,
  IconMessage,
  IconMonitor,
  IconMoon,
  IconPaperclip,
  IconPlus,
  IconSend,
  IconSnapshot,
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
  // v1.3 state: ask_user questions, plan checklist, context meter, attachments.
  const [questions, setQuestions] = useState<QuestionRequestPush[]>([]);
  const [planItems, setPlanItems] = useState<PlanItemView[]>([]);
  // v1.4 state: composer Plan/Build mode, latest diagnostics, last plan text.
  const [mode, setModeState] = useState<AgentMode>("build");
  const [diagnostics, setDiagnostics] = useState<IpcDiagnosticsState | null>(null);
  const [lastPlanText, setLastPlanText] = useState<string | null>(null);
  const [contextInfo, setContextInfo] = useState<IpcContextInfo | null>(null);
  // v1.5 state: slash commands for the composer "/" popup.
  const [slashCommands, setSlashCommands] = useState<IpcSlashCommand[]>([]);
  const [attachments, setAttachments] = useState<RunAttachmentInput[]>([]);
  const [allFiles, setAllFiles] = useState<string[] | null>(null);
  const attachInputRef = useRef<HTMLInputElement | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  // v1.6 state: session tabs (each tab = one session of this workspace,
  // with its own cached conversation), per-turn Undo, tab export menu.
  const [tabs, setTabs] = useState<Array<{ id: string; label: string }>>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const tabChatsRef = useRef(new Map<string, ChatItem[]>());
  const tabCounterRef = useRef(0);
  const currentSessionRef = useRef<string | null>(null);
  const [undoState, setUndoState] = useState<UndoState | null>(null);
  const [undoConfirm, setUndoConfirm] = useState(false);
  const [tabMenuId, setTabMenuId] = useState<string | null>(null);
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

  /** v1.6: whether the active session has an auto-checkpoint to undo to. */
  const refreshUndoState = useCallback(async () => {
    const res = await forge.undoState();
    if (res.ok) setUndoState(res.data);
  }, []);

  // Keep the active tab's conversation cached under its session id, so
  // switching tabs restores exactly what that tab showed.
  useEffect(() => {
    if (activeTabId) tabChatsRef.current.set(activeTabId, chat);
  }, [chat, activeTabId]);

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
      setPlanItems([]);
      setModeState("build");
      setDiagnostics(null);
      setLastPlanText(null);
      setContextInfo(null);
      setAttachments([]);
      setAllFiles(null);
      setChat([]);
      setLastResult(null);
      setUndoConfirm(false);
      setTabMenuId(null);
      // v1.6: opening a workspace starts a fresh tab strip with the one
      // live session the core created (or resumed) for it.
      const sid = info.sessionId ?? `local-${++tabCounterRef.current}`;
      tabCounterRef.current = Math.max(tabCounterRef.current, 1);
      currentSessionRef.current = sid;
      tabChatsRef.current = new Map();
      setTabs([{ id: sid, label: "Session 1" }]);
      setActiveTabId(sid);
      setView("workspace");
      setTree({ dirs: {}, expanded: new Set(), loading: new Set() });
      setPreview(null);
      setGit(null);
      const cmds = await forge.listCommands();
      if (cmds.ok) setSlashCommands(cmds.data);
      await loadDir("");
      await refreshGit();
      await refreshSessions();
      await refreshRecents();
      await refreshUndoState();
    },
    [loadDir, refreshGit, refreshSessions, refreshRecents, refreshUndoState],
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
        if (event.name === "formatter" && data && typeof data["status"] === "string") {
          // v1.5: the post-edit formatter reports as an Activity note,
          // not a tool row: "Formatted <file>" / "Formatter failed: …".
          if (data["status"] === "formatted") {
            pushActivity({
              kind: "info",
              title: `Formatted ${String(data["file"] ?? "")}`,
              ok: true,
            });
          } else if (data["status"] === "failed") {
            pushActivity({
              kind: "info",
              title: `Formatter failed: ${String(data["message"] ?? "unknown error")}`,
              ok: false,
            });
          }
        } else if (event.name === "task" && data) {
          // v1.5: a subagent run — its steps nest, collapsed, under the
          // task row; the child's summary is the detail.
          const steps = Array.isArray(data["steps"])
            ? (data["steps"] as Array<Record<string, unknown>>).map((s) =>
                s["type"] === "tool_result"
                  ? `${String(s["name"] ?? "tool")} → ${s["ok"] ? "ok" : "failed"}`
                  : `${String(s["type"] ?? "")} ${String(s["name"] ?? "")}`.trim(),
              )
            : [];
          pushActivity({
            kind: "tool_result",
            title: `task → ${event.ok ? "ok" : "failed"} (subagent session ${String(data["childSessionId"] ?? "?").slice(0, 8)}…)`,
            ...(event.ok !== undefined ? { ok: event.ok } : {}),
            ...(typeof data["summary"] === "string" ? { detail: data["summary"] } : {}),
            ...(steps.length > 0 ? { children: steps } : {}),
          });
        } else {
          pushActivity({
            kind: "tool_result",
            title: `${event.name ?? "tool"} → ${event.ok ? "ok" : "failed"}`,
            ...(event.ok !== undefined ? { ok: event.ok } : {}),
            ...(detail ? { detail } : {}),
          });
        }
        if (event.name === "project_diagnostics" && event.ok && data) {
          const status = data["status"];
          if (
            typeof data["detected"] === "boolean" &&
            (status === "clean" ||
              status === "errors" ||
              status === "no_check" ||
              status === "failed")
          ) {
            setDiagnostics({
              detected: data["detected"],
              ...(typeof data["label"] === "string" ? { label: data["label"] } : {}),
              status,
              errorCount: typeof data["errorCount"] === "number" ? data["errorCount"] : 0,
              ...(data["exitCode"] === null || typeof data["exitCode"] === "number"
                ? { exitCode: data["exitCode"] as number | null }
                : {}),
              checkedAt: typeof data["checkedAt"] === "string" ? data["checkedAt"] : "",
            });
          }
        }
        if (event.name === "update_plan" && event.ok && data && Array.isArray(data["items"])) {
          const items = (data["items"] as unknown[]).filter(
            (i): i is PlanItemView =>
              typeof i === "object" &&
              i !== null &&
              typeof (i as PlanItemView).text === "string" &&
              ["pending", "in_progress", "done"].includes((i as PlanItemView).status),
          );
          setPlanItems(items);
          pushActivity({
            kind: "info",
            title: `Plan updated: ${items.map((i) => `${i.status === "done" ? "✓" : i.status === "in_progress" ? "›" : "·"} ${i.text}`).join(" · ")}`,
            ok: true,
          });
        }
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
      if (result.context) setContextInfo(result.context);
      if (result.diagnostics) setDiagnostics(result.diagnostics);
      // A finished Plan-mode run leaves a written plan the user can hand
      // straight to Build mode (v1.4).
      if (result.mode === "plan" && result.stopReason === "final" && result.finalText) {
        setLastPlanText(result.finalText);
      }
      pushActivity({
        kind: "info",
        title: `Run finished (${result.stopReason}) — checks: ${result.checks.status}`,
        ok: result.stopReason === "final",
      });
      void refreshGit();
      void refreshAudit();
      void refreshSessions();
      void refreshUndoState();
    });

    const offApproval = forge.onApprovalRequest((req) => {
      setApprovals((prev) => [...prev.filter((a) => a.approvalId !== req.approvalId), req]);
      pushActivity({ kind: "approval", title: `Approval requested: ${req.summary}` });
    });

    const offQuestion = forge.onQuestionRequest((req) => {
      setQuestions((prev) => [...prev.filter((q) => q.questionId !== req.questionId), req]);
      pushActivity({ kind: "approval", title: `Question asked: ${req.question}` });
    });

    return () => {
      offEvent();
      offDone();
      offApproval();
      offQuestion();
    };
  }, [pushActivity, pushChat, refreshGit, refreshAudit, refreshSessions, refreshUndoState]);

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

  const sendTask = async (text: string, runMode: AgentMode) => {
    if (!workspace) {
      setNotice("Open a workspace folder before sending a task.");
      return;
    }
    const sentAttachments = attachments;
    setTask("");
    setAttachments([]);
    setLastResult(null);
    pushChat(
      "user",
      sentAttachments.length > 0
        ? `${text}\n[attached: ${sentAttachments.map((a) => (a.kind === "file" ? a.path : a.name)).join(", ")}]`
        : text,
    );
    const res = await forge.runAgent(
      text,
      settings?.effort ?? "auto",
      sentAttachments.length > 0 ? sentAttachments : undefined,
      runMode,
    );
    if (!res.ok) {
      pushChat("error", `Could not start the run: ${res.error.message}`);
      return;
    }
    setRunning(res.data.runId);
  };

  const handleSend = async () => {
    const text = task.trim();
    if (!text || running) return;
    // Slash commands (v1.5): a leading /name either runs a built-in
    // action or expands a custom command template into the task text.
    if (text.startsWith("/")) {
      const m = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text);
      const cmd = m ? slashCommands.find((c) => c.name === m[1]) : undefined;
      if (cmd?.action) {
        setTask("");
        await runSlashAction(cmd.action);
        return;
      }
      if (cmd?.body) {
        const args = (m?.[2] ?? "").trim();
        const expanded = cmd.body.includes("$ARGUMENTS")
          ? cmd.body.replaceAll("$ARGUMENTS", args)
          : args
            ? `${cmd.body}\n\n${args}`
            : cmd.body;
        await sendTask(expanded, mode);
        return;
      }
    }
    await sendTask(text, mode);
  };

  /** Built-in slash actions (v1.5): composer-local, no agent run. */
  const runSlashAction = async (action: NonNullable<IpcSlashCommand["action"]>) => {
    if (action === "compact") await handleCompactNow();
    else if (action === "checkpoint") await handleCheckpoint();
    else if (action === "plan") await handleSetMode("plan");
    else if (action === "build") await handleSetMode("build");
  };

  /** The "/" token currently being typed at the start of the composer, if any. */
  const slashMatch = /^\/([a-zA-Z0-9_-]*)$/.exec(task);
  const slashQuery = slashMatch ? (slashMatch[1] ?? "") : null;
  const slashChoices =
    slashQuery !== null
      ? slashCommands
          .filter((c) => c.name.toLowerCase().startsWith(slashQuery.toLowerCase()))
          .slice(0, 8)
      : [];

  const pickSlashCommand = (cmd: IpcSlashCommand) => {
    if (cmd.action) {
      setTask("");
      void runSlashAction(cmd.action);
      return;
    }
    // Custom command: keep the invocation in the box so the user can
    // type its arguments; expansion happens on Send.
    setTask(`/${cmd.name} `);
  };

  /** Plan/Build toggle (v1.4): persisted per session by the core. */
  const handleSetMode = async (next: AgentMode) => {
    setModeState(next);
    if (next === "build") setLastPlanText(null);
    await forge.setMode(next);
  };

  /** "Build this plan" (v1.4): switch to Build mode and send the plan as the task. */
  const handleBuildPlan = async () => {
    if (!lastPlanText || running) return;
    const plan = lastPlanText;
    setModeState("build");
    setLastPlanText(null);
    await forge.setMode("build");
    await sendTask(`Implement this plan:\n\n${plan}`, "build");
  };

  /**
   * Resume a stored session (v1.4): the core reopens its workspace and
   * loads the stored conversation; the chat is seeded from it. Sessions
   * without stored messages get the honest audit-only notice.
   */
  const handleResumeSession = async (id: string) => {
    const res = await forge.resumeSession(id);
    if (!res.ok) {
      setNotice(`Could not resume that session: ${res.error.message}`);
      return;
    }
    await openWorkspaceInfo(res.data.workspace);
    setModeState(res.data.mode);
    setChat(
      res.data.messages.map((m) => ({
        id: nid(),
        kind: m.role === "user" ? ("user" as const) : ("agent" as const),
        text: m.content,
      })),
    );
    setNotice(
      res.data.hasMessages
        ? "Session resumed — the stored conversation was restored and new messages continue in the same session."
        : "This session was created before v1.4 and has no stored messages — only its audit trail exists. The workspace is open and the session continues from a fresh conversation.",
    );
  };

  // ---- v1.6: session tabs, undo, worktree, VS Code, export --------------

  /** Clears the per-session surfaces when a brand-new tab/session starts. */
  const resetConversationSurface = () => {
    setChat([]);
    setPlanItems([]);
    setDiagnostics(null);
    setLastPlanText(null);
    setContextInfo(null);
    setAttachments([]);
    setLastResult(null);
    setUndoConfirm(false);
    setTabMenuId(null);
  };

  /**
   * New session tab: the core starts a fresh session in the same
   * workspace; the tab strip gains a tab bound to it. Refused while a
   * run is active — runs are workspace-global (one at a time), and a
   * tab created mid-run would inherit a run it did not start.
   */
  const handleNewTab = async () => {
    if (running) {
      setNotice(
        "A run is in progress — wait for it to finish or stop it before opening a new tab.",
      );
      return;
    }
    const res = await forge.newSession();
    if (!res.ok) {
      setNotice(`Could not start a new session: ${res.error.message}`);
      return;
    }
    const tab = {
      id: res.data.sessionId,
      label: `Session ${++tabCounterRef.current}`,
    };
    currentSessionRef.current = tab.id;
    setTabs((prev) => [...prev, tab]);
    setActiveTabId(tab.id);
    resetConversationSurface();
    await refreshSessions();
    await refreshUndoState();
  };

  /**
   * Switches the active tab. Each tab keeps its own conversation (the
   * renderer's cache, backed by the core's stored messages via
   * resume). Switching is disabled while a run is active: the core's
   * single run, its approval cards, and its questions belong to the
   * tab that started them, and switching would strand them.
   */
  const handleSwitchTab = async (tabId: string) => {
    if (tabId === activeTabId) return;
    if (running) {
      setNotice(
        "A run is in progress in the current tab — tab switching is disabled until it finishes, so its approvals and questions stay in front of you.",
      );
      return;
    }
    const cached = tabChatsRef.current.get(tabId);
    if (tabId !== currentSessionRef.current && !tabId.startsWith("local-")) {
      const res = await forge.resumeSession(tabId);
      if (!res.ok) {
        setNotice(`Could not switch to that session: ${res.error.message}`);
        return;
      }
      currentSessionRef.current = tabId;
      setModeState(res.data.mode);
      setActiveTabId(tabId);
      setChat(
        cached ??
          res.data.messages.map((m) => ({
            id: nid(),
            kind: m.role === "user" ? ("user" as const) : ("agent" as const),
            text: m.content,
          })),
      );
    } else {
      setActiveTabId(tabId);
      if (cached) setChat(cached);
    }
    setUndoConfirm(false);
    setTabMenuId(null);
    await refreshUndoState();
  };

  const handleCloseTab = (tabId: string) => {
    if (tabs.length <= 1 || running) return;
    tabChatsRef.current.delete(tabId);
    const next = tabs.filter((t) => t.id !== tabId);
    setTabs(next);
    if (tabId === activeTabId) {
      const neighbor = next[next.length - 1];
      if (neighbor) void handleSwitchTab(neighbor.id);
    }
  };

  /** Undo, confirmed: the core restores the files and returns the note. */
  const handleUndoConfirmed = async () => {
    setUndoConfirm(false);
    const res = await forge.undoLastTurn();
    if (!res.ok) {
      setNotice(`Undo failed: ${res.error.message}`);
      return;
    }
    pushChat("agent", res.data.note);
    pushActivity({
      kind: "info",
      title: `Undid last turn — ${res.data.filesRestored} file(s) restored from the auto-checkpoint`,
      ok: true,
    });
    await refreshGit();
    await refreshAudit();
    await refreshUndoState();
  };

  /** Export one session (History rows and tab menus share this path). */
  const handleExportSession = async (id: string, format: "markdown" | "json") => {
    setTabMenuId(null);
    const res = await forge.exportSession(id, format);
    if (!res.ok) {
      setNotice(`Export failed: ${res.error.message}`);
      return;
    }
    const save = await forge.saveExportFile(res.data.filename, res.data.content);
    if (!save.ok) {
      setNotice(`Export failed: ${save.error.message}`);
      return;
    }
    setNotice(
      save.data.saved
        ? `Session exported to ${save.data.path ?? res.data.filename}.`
        : "Export cancelled — no file was written.",
    );
  };

  /**
   * "Open worktree copy": the core runs git worktree add into a sibling
   * folder on a new forge/<slug> branch; the copy then opens as its own
   * project. Non-git failures surface git's honest error as a notice.
   */
  const handleWorktree = async (path?: string) => {
    const res = await forge.createWorktree(path);
    if (!res.ok) {
      setNotice(`Worktree copy not created: ${res.error.message}`);
      return;
    }
    setNotice(
      `Worktree copy created at ${res.data.root} on branch ${res.data.branch} — opening it as its own project.`,
    );
    await handleOpenProject(res.data.root);
  };

  const handleOpenVsCode = async () => {
    const res = await forge.openInVsCode();
    if (!res.ok) {
      setNotice(res.error.message);
    } else {
      setNotice("Opened this workspace in VS Code.");
    }
  };

  // ---- @mentions + attachments (v1.3) -----------------------------------

  /** The @token currently being typed at the end of the task, if any. */
  const mentionMatch = /(?:^|\s)@([^\s]*)$/.exec(task);
  const mentionQuery = mentionMatch ? (mentionMatch[1] ?? "") : null;
  const mentionChoices =
    mentionQuery !== null && allFiles
      ? allFiles.filter((f) => f.toLowerCase().includes(mentionQuery.toLowerCase())).slice(0, 8)
      : [];

  const ensureAllFiles = async () => {
    if (allFiles !== null) return;
    const res = await forge.listAllFiles();
    if (res.ok) setAllFiles(res.data.files);
  };

  const pickMention = (path: string) => {
    setTask((prev) =>
      prev.replace(/(?:^|\s)@([^\s]*)$/, (m) => `${m.startsWith("@") ? "" : " "}@${path} `),
    );
    setAttachments((prev) =>
      prev.some((a) => a.kind === "file" && a.path === path)
        ? prev
        : [...prev, { kind: "file", path }],
    );
  };

  const addImageDataUrl = (name: string, dataUrl: string) => {
    setAttachments((prev) => [...prev, { kind: "image", name, dataUrl }]);
  };

  const handleAttachFiles = async (files: FileList | null) => {
    if (!files) return;
    for (const file of [...files]) {
      if (file.type.startsWith("image/")) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error("read failed"));
          reader.readAsDataURL(file);
        }).catch(() => null);
        if (dataUrl) addImageDataUrl(file.name, dataUrl);
        else setNotice(`Could not read the image ${file.name}.`);
      } else {
        const content = await file.text().catch(() => null);
        if (content !== null) {
          setAttachments((prev) => [...prev, { kind: "text", name: file.name, content }]);
        } else {
          setNotice(`Could not read ${file.name} as text.`);
        }
      }
    }
  };

  const handleQuestion = async (questionId: string, answer: string | null) => {
    const req = questions.find((q) => q.questionId === questionId);
    await forge.respondQuestion(questionId, answer);
    setQuestions((prev) => prev.filter((q) => q.questionId !== questionId));
    pushActivity({
      kind: "approval",
      title:
        answer === null
          ? `Question cancelled (run cancelled): ${req?.question ?? questionId}`
          : `Question answered: ${answer}`,
      ok: answer !== null,
    });
  };

  const handleCompactNow = async () => {
    const res = await forge.compactNow();
    if (res.ok) {
      setContextInfo(res.data.context);
      setNotice(res.data.message);
      pushActivity({
        kind: "info",
        title: res.data.message,
        ok: res.data.compacted,
      });
    } else {
      setNotice(`Compaction failed: ${res.error.message}`);
    }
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

  /** v1.7: save/remove one profile's API key, then refresh the view so
   * the profile's masked "API key saved" state is current. */
  const handleSetProfileApiKey = async (
    profileId: string,
    apiKey: string | null,
  ): Promise<string | null> => {
    const res = await forge.setProfileApiKey(profileId, apiKey);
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
            onScanProfile={(url, opts) => forge.scanProfile(url, opts)}
            onListPresets={() => forge.listPresets()}
            onSetProfileApiKey={handleSetProfileApiKey}
            onListSkills={() => forge.listSkills()}
            onListCommands={() => forge.listCommands()}
            onMcpStatus={() => forge.mcpStatus()}
            onRestartMcpServer={(name) => forge.restartMcpServer(name)}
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
          onResume={(id) => void handleResumeSession(id)}
          onWorktree={(root) => void handleWorktree(root)}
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
            <div className="session-tabs" aria-label="Session tabs and workspace actions">
              <div className="session-tab-strip" role="tablist" aria-label="Open sessions">
                {tabs.map((tab) => (
                  <div
                    key={tab.id}
                    className={`session-tab${tab.id === activeTabId ? " active" : ""}`}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab.id === activeTabId}
                      className="session-tab-main"
                      onClick={() => void handleSwitchTab(tab.id)}
                      disabled={running !== null && tab.id !== activeTabId}
                      title={
                        running !== null && tab.id !== activeTabId
                          ? "Tab switching is disabled while a run is in progress"
                          : tab.label
                      }
                    >
                      {tab.label}
                    </button>
                    <button
                      type="button"
                      className="session-tab-icon"
                      aria-label={`Session actions for ${tab.label}`}
                      aria-haspopup="menu"
                      aria-expanded={tabMenuId === tab.id}
                      onClick={() => setTabMenuId(tabMenuId === tab.id ? null : tab.id)}
                    >
                      ⋯
                    </button>
                    {tabs.length > 1 ? (
                      <button
                        type="button"
                        className="session-tab-icon"
                        aria-label={`Close ${tab.label}`}
                        onClick={() => handleCloseTab(tab.id)}
                        disabled={running !== null}
                        title={
                          running !== null
                            ? "Tabs cannot be closed while a run is in progress"
                            : `Close ${tab.label}`
                        }
                      >
                        ×
                      </button>
                    ) : null}
                    {tabMenuId === tab.id ? (
                      <div className="session-tab-menu" role="menu" aria-label="Session actions">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => void handleExportSession(tab.id, "markdown")}
                        >
                          Export as Markdown
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => void handleExportSession(tab.id, "json")}
                        >
                          Export as JSON
                        </button>
                      </div>
                    ) : null}
                  </div>
                ))}
                <button
                  type="button"
                  className="session-tab-new"
                  aria-label="New session tab"
                  onClick={() => void handleNewTab()}
                >
                  <IconPlus size={13} />
                  New tab
                </button>
              </div>
              <span className="spacer" />
              <div className="workspace-actions">
                <button
                  type="button"
                  onClick={() => setUndoConfirm(true)}
                  disabled={!undoState?.available || running !== null}
                  aria-label="Undo last turn"
                  title={
                    undoState?.available
                      ? `Restore the workspace files to before the last turn (${undoState.label ?? "auto-checkpoint"})`
                      : "Undo becomes available after a turn — an auto-checkpoint is taken before each turn"
                  }
                >
                  <IconSnapshot size={13} />
                  Undo last turn
                </button>
                <button
                  type="button"
                  onClick={() => void handleWorktree()}
                  disabled={git !== null && !git.isRepo}
                  aria-label="Open worktree copy"
                  title={
                    git !== null && !git.isRepo
                      ? "Worktree copies need a git repository — this workspace is not one"
                      : "Create a git worktree copy of this workspace on a new branch and open it as its own project"
                  }
                >
                  <IconGitBranch size={13} />
                  Worktree
                </button>
                <button
                  type="button"
                  onClick={() => void handleOpenVsCode()}
                  aria-label="Open in VS Code"
                  title="Open this workspace in VS Code (runs `code <workspace>`)"
                >
                  Open in VS Code
                </button>
              </div>
            </div>

            {undoConfirm ? (
              <div className="undo-confirm" role="alertdialog" aria-label="Confirm undo last turn">
                <span>
                  Restore the workspace files to how they were before the last turn? Changes from
                  that turn will be removed from the files (the conversation keeps a note of the
                  undo).
                </span>
                <button type="button" className="danger" onClick={() => void handleUndoConfirmed()}>
                  Restore files
                </button>
                <button type="button" onClick={() => setUndoConfirm(false)}>
                  Cancel
                </button>
              </div>
            ) : null}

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

            {workspace?.instructions && workspace.instructions.length > 0 ? (
              <div className="instructions-line" aria-label="Loaded instruction files">
                <span className="muted">Instructions:</span>{" "}
                {workspace.instructions.map((f) => (
                  <span key={f.path} className="chip" title={f.path}>
                    {f.name} ({f.source})
                  </span>
                ))}
                {workspace.instructionsTruncated ? (
                  <span className="badge warn">truncated at 32 KB</span>
                ) : null}
              </div>
            ) : null}

            {planItems.length > 0 ? <PlanCard items={planItems} /> : null}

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

            {diagnostics ? (
              <div className="checks-line" aria-label="Diagnostics status">
                Diagnostics:{" "}
                {!diagnostics.detected ? (
                  <span className="muted">no check detected in this workspace</span>
                ) : diagnostics.status === "clean" ? (
                  <span className="ok-text">{diagnostics.label} — clean</span>
                ) : diagnostics.status === "errors" ? (
                  <span className="error-text">
                    {diagnostics.label} — {diagnostics.errorCount} error
                    {diagnostics.errorCount === 1 ? "" : "s"}
                  </span>
                ) : (
                  <span className="muted">{diagnostics.label} — check could not complete</span>
                )}
              </div>
            ) : null}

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

            {approvals.length > 0 || questions.length > 0 ? (
              <div className="approval-area" aria-label="Pending approvals and questions">
                {approvals.map((req) => (
                  <ApprovalCard
                    key={req.approvalId}
                    request={req}
                    onRespond={(id, ok) => void handleApproval(id, ok)}
                  />
                ))}
                {questions.map((req) => (
                  <QuestionCard
                    key={req.questionId}
                    request={req}
                    onRespond={(id, answer) => void handleQuestion(id, answer)}
                  />
                ))}
              </div>
            ) : null}

            <div className="composer">
              {lastPlanText && mode === "plan" ? (
                <div className="plan-ready" aria-label="Plan ready">
                  <span className="small">
                    The plan above is ready — switch to Build mode and run it as the task.
                  </span>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => void handleBuildPlan()}
                    disabled={running !== null}
                  >
                    Build this plan
                  </button>
                </div>
              ) : null}
              {attachments.length > 0 ? (
                <div className="attachment-chips" aria-label="Attachments">
                  {attachments.map((a, i) => (
                    <span key={i} className="attachment-chip">
                      <span className="mono">{a.kind === "file" ? `@${a.path}` : a.name}</span>
                      <button
                        type="button"
                        aria-label={`Remove attachment ${a.kind === "file" ? a.path : a.name}`}
                        onClick={() => setAttachments((prev) => prev.filter((_, j) => j !== i))}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
              {slashQuery !== null && slashChoices.length > 0 ? (
                <div className="mention-picker" role="listbox" aria-label="Slash commands">
                  {slashChoices.map((c) => (
                    <button
                      key={`${c.source}:${c.name}`}
                      type="button"
                      role="option"
                      aria-selected={false}
                      aria-label={`Run slash command ${c.name}`}
                      className="mention-item"
                      onClick={() => pickSlashCommand(c)}
                    >
                      <span className="mono">/{c.name}</span>{" "}
                      <span className="muted">{c.description}</span>{" "}
                      <span className="badge">{c.source}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {mentionQuery !== null && mentionChoices.length > 0 ? (
                <div className="mention-picker" role="listbox" aria-label="Mention a file">
                  {mentionChoices.map((f) => (
                    <button
                      key={f}
                      type="button"
                      role="option"
                      aria-selected={false}
                      aria-label={`Mention ${f}`}
                      className="mention-item mono"
                      onClick={() => pickMention(f)}
                    >
                      @{f}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="composer-main">
                <label htmlFor="task-input" className="muted" style={{ margin: 0 }}>
                  Task
                </label>
                <textarea
                  id="task-input"
                  rows={2}
                  value={task}
                  onChange={(e) => {
                    setTask(e.target.value);
                    if (/(?:^|\s)@[^\s]*$/.test(e.target.value)) void ensureAllFiles();
                  }}
                  onPaste={(e) => {
                    for (const item of [...e.clipboardData.items]) {
                      if (item.type.startsWith("image/")) {
                        const file = item.getAsFile();
                        if (!file) continue;
                        const reader = new FileReader();
                        reader.onload = () =>
                          addImageDataUrl(file.name || "pasted-image", String(reader.result));
                        reader.readAsDataURL(file);
                      }
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder={
                    workspace
                      ? mode === "plan"
                        ? "Describe what to plan… (Plan mode is read-only, Enter to send)"
                        : "Describe a task… (/ for commands, @ mentions a file, Enter to send)"
                      : "Open a workspace folder first"
                  }
                  disabled={!workspace}
                />
                <input
                  ref={attachInputRef}
                  type="file"
                  multiple
                  hidden
                  aria-label="Attach files"
                  onChange={(e) => {
                    void handleAttachFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  aria-label="Attach a file or image"
                  title="Attach a file or image"
                  disabled={!workspace}
                  onClick={() => attachInputRef.current?.click()}
                >
                  <IconPaperclip size={14} />
                </button>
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
                <div className="mode-toggle" role="group" aria-label="Composer mode">
                  <button
                    type="button"
                    aria-pressed={mode === "plan"}
                    className={mode === "plan" ? "mode-active" : ""}
                    onClick={() => void handleSetMode("plan")}
                    title="Plan mode: read-only — the agent inspects and finishes with a written plan"
                  >
                    Plan
                  </button>
                  <button
                    type="button"
                    aria-pressed={mode === "build"}
                    className={mode === "build" ? "mode-active" : ""}
                    onClick={() => void handleSetMode("build")}
                    title="Build mode: full access under the approval policy"
                  >
                    Build
                  </button>
                </div>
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
                {(() => {
                  const cw = contextInfo?.contextWindow ?? settings?.contextWindow ?? 32768;
                  const tokens = contextInfo?.estimatedTokens ?? 0;
                  const pct = contextInfo?.percent ?? 0;
                  return (
                    <span className="context-meter" aria-label="Context usage">
                      <span className="context-bar" aria-hidden>
                        <span
                          className={`context-fill${pct >= 85 ? " high" : ""}`}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </span>
                      <span className="muted small">
                        Context {tokens.toLocaleString()} / {cw.toLocaleString()} ({pct}%)
                        {contextInfo?.providerTokens ? " · provider-reported" : " · estimated"}
                        {contextInfo?.compacted ? " · compacted" : ""}
                        {contextInfo?.compactionFailed ? " · compaction failed" : ""}
                      </span>
                      <button
                        type="button"
                        className="ghost small"
                        aria-label="Compact now"
                        onClick={() => void handleCompactNow()}
                      >
                        Compact now
                      </button>
                    </span>
                  );
                })()}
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
                  {workspace?.instructions && workspace.instructions.length > 0 ? (
                    <div className="instructions-panel" aria-label="Instruction files">
                      <h2 className="section-title">Instructions (AGENTS.md)</h2>
                      {workspace.instructions.map((f) => (
                        <div key={f.path} className="small muted">
                          <span className="mono">{f.name}</span> · {f.source} · {f.chars} chars
                        </div>
                      ))}
                      {workspace.instructionsTruncated ? (
                        <div className="small error-text">
                          Combined instructions exceeded the 32 KB budget and were truncated.
                        </div>
                      ) : null}
                    </div>
                  ) : null}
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
                  onResume={(id) => void handleResumeSession(id)}
                  onExport={(id, format) => void handleExportSession(id, format)}
                />
              ) : null}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
