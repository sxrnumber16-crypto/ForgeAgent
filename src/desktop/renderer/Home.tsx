import { useState } from "react";
import type { IpcSessionInfo, RecentWorkspace } from "../shared/ipc-types";
import { IconFolderOpen, IconGear, IconPlus, IconSearch, LogoMark } from "./icons";

/**
 * Home screen (v1.1): the app's starting view. Projects are the real
 * recent-workspaces list persisted by the core; Recent sessions are the
 * store's session rows. Session rows carry a workspaceRoot, so a click
 * reopens that workspace (which starts a fresh desktop session there) —
 * rows without a root are display-only.
 *
 * Note on session titles: the store's `title` field is a source tag
 * ("desktop" / "cli:<cmd>"), not a task summary, so rows are labelled
 * with the workspace name and date instead of pretending the tag is a
 * title.
 */

/** Muted avatar backgrounds, assigned stably by hashing the name. */
const AVATAR_COLORS = [
  "#7a6c5d",
  "#5d7261",
  "#5d6b7a",
  "#72615d",
  "#655d7a",
  "#7a5d68",
  "#5d7a76",
  "#767a5d",
  "#6b5d4f",
  "#4f6172",
];

export function avatarColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length] ?? AVATAR_COLORS[0]!;
}

export function relativeTime(iso: string): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return iso;
  const seconds = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(then).toLocaleDateString();
}

function baseName(root: string): string {
  const parts = root.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? root;
}

export function Home({
  recents,
  sessions,
  onOpenFolder,
  onOpenProject,
  onOpenSettings,
  onResume,
  onWorktree,
}: {
  recents: RecentWorkspace[];
  sessions: IpcSessionInfo[];
  onOpenFolder: () => void;
  onOpenProject: (root: string) => void;
  onOpenSettings: () => void;
  /** Resume a stored session with its conversation (v1.4). */
  onResume: (id: string) => void;
  /** Open a git worktree copy of the project (v1.6). Non-git projects
   * surface the core's honest error as a notice. */
  onWorktree: (root: string) => void;
}) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const matches = (text: string) => needle === "" || text.toLowerCase().includes(needle);
  const projects = recents.filter((r) => matches(r.name) || matches(r.root));
  const shownSessions = sessions.filter(
    (s) => matches(s.workspaceRoot ?? "") || matches(baseName(s.workspaceRoot ?? "")),
  );
  const isEmpty = recents.length === 0 && sessions.length === 0;

  return (
    <div className="home">
      <div className="home-column">
        <div className="home-search">
          <IconSearch size={15} />
          <input
            type="text"
            aria-label="Search projects and sessions"
            placeholder="Search projects and sessions…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {isEmpty && needle === "" ? (
          <div className="home-empty">
            <LogoMark size={52} />
            <p>Open a project folder to begin.</p>
            <button type="button" className="primary" onClick={onOpenFolder}>
              <IconFolderOpen size={15} />
              Open folder…
            </button>
          </div>
        ) : (
          <div className="home-grid">
            <section aria-label="Projects">
              <div className="home-section-head">
                <h2>Projects</h2>
                <button type="button" className="ghost small-btn" onClick={onOpenFolder}>
                  <IconFolderOpen size={14} />
                  Open folder…
                </button>
              </div>
              {projects.length === 0 ? (
                <p className="muted small">No projects match.</p>
              ) : (
                projects.map((p) => (
                  <div key={p.root} className="project-row">
                    <button
                      type="button"
                      className="project-main"
                      onClick={() => onOpenProject(p.root)}
                      aria-label={`Open project ${p.name}`}
                    >
                      <span
                        className="avatar"
                        style={{ background: avatarColor(p.name) }}
                        aria-hidden
                      >
                        {(p.name.charAt(0) || "?").toUpperCase()}
                      </span>
                      <span className="project-text">
                        <span className="project-name">{p.name}</span>
                        <span className="project-path">{p.root}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="ghost small-btn new-session-btn"
                      onClick={() => onOpenProject(p.root)}
                      aria-label={`New session in ${p.name}`}
                      title="Open this project — a new session starts there"
                    >
                      <IconPlus size={13} />
                      New session
                    </button>
                    <button
                      type="button"
                      className="ghost small-btn worktree-btn"
                      onClick={() => onWorktree(p.root)}
                      aria-label={`Open worktree copy of ${p.name}`}
                      title="Create a git worktree copy of this project (sibling folder, new forge/ branch) and open it — git projects only"
                    >
                      Worktree
                    </button>
                  </div>
                ))
              )}
            </section>

            <section aria-label="Recent sessions">
              <div className="home-section-head">
                <h2>Recent sessions</h2>
              </div>
              {shownSessions.length === 0 ? (
                <p className="muted small">No sessions yet.</p>
              ) : (
                shownSessions.map((s) => {
                  // The store's title is a source tag ("desktop" /
                  // "cli:<cmd>") — only a title that is not a tag is
                  // shown as one; otherwise the workspace name labels
                  // the row.
                  const realTitle =
                    s.title && s.title !== "desktop" && !s.title.startsWith("cli:")
                      ? s.title
                      : null;
                  const label =
                    realTitle ?? (s.workspaceRoot ? baseName(s.workspaceRoot) : "Session");
                  const inner = (
                    <>
                      <span className="session-text">
                        <span className="session-name">{label}</span>
                        <span className="session-meta">
                          {relativeTime(s.createdAt)}
                          {s.workspaceRoot ? ` · ${s.workspaceRoot}` : ""}
                        </span>
                      </span>
                    </>
                  );
                  return s.workspaceRoot ? (
                    <div key={s.id} className="session-row-wrap">
                      <button
                        type="button"
                        className="session-row"
                        onClick={() => onOpenProject(s.workspaceRoot as string)}
                        aria-label={`Open workspace of session from ${s.createdAt}`}
                      >
                        {inner}
                      </button>
                      <button
                        type="button"
                        className="ghost small-btn resume-btn"
                        onClick={() => onResume(s.id)}
                        aria-label={`Resume session from ${s.createdAt}`}
                        title={
                          s.hasMessages
                            ? "Resume: restore this session's stored conversation"
                            : "Resume: no stored conversation (audit history only)"
                        }
                      >
                        Resume
                      </button>
                    </div>
                  ) : (
                    <div key={s.id} className="session-row static">
                      {inner}
                    </div>
                  );
                })
              )}
            </section>
          </div>
        )}

        <div className="home-footer">
          <button type="button" className="ghost" onClick={onOpenSettings}>
            <IconGear size={15} />
            Settings
          </button>
        </div>
      </div>
    </div>
  );
}
