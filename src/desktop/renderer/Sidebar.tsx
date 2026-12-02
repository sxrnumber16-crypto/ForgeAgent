import { useState } from "react";
import type { IpcDirEntry, IpcGitStatus, WorkspaceInfo } from "../shared/ipc-types";
import {
  fileIcon,
  IconChevronDown,
  IconChevronRight,
  IconFolder,
  IconFolderOpen,
  IconGitBranch,
  IconRefresh,
  IconSearch,
  IconSnapshot,
} from "./icons";

export interface TreeState {
  /** relPath ("" for root) → entries of that directory. */
  dirs: Record<string, IpcDirEntry[]>;
  expanded: Set<string>;
  loading: Set<string>;
}

/**
 * Workspace sidebar: open-folder control, the lazy file tree, git change
 * indicators, and workspace-level actions (refresh, checkpoint). The
 * tree only ever shows what the core's sandboxed listing returns — secret
 * files and excluded directories never reach the renderer at all.
 */
export function Sidebar({
  workspace,
  tree,
  git,
  selectedPath,
  onPickWorkspace,
  onToggleDir,
  onSelectFile,
  onRefresh,
  onCheckpoint,
}: {
  workspace: WorkspaceInfo | null;
  tree: TreeState;
  git: IpcGitStatus | null;
  selectedPath: string | null;
  onPickWorkspace: () => void;
  onToggleDir: (path: string) => void;
  onSelectFile: (path: string) => void;
  onRefresh: () => void;
  onCheckpoint: () => void;
}) {
  const [query, setQuery] = useState("");
  const changed = new Set((git?.entries ?? []).map((e) => e.path));
  const dirChanged = (dirPath: string): boolean => {
    const prefix = dirPath + "/";
    for (const p of changed) if (p.startsWith(prefix)) return true;
    return false;
  };

  const renderFileButton = (entry: IpcDirEntry) => {
    const isChanged = changed.has(entry.path);
    const { Icon, cls } = fileIcon(entry.name);
    return (
      <button
        type="button"
        aria-label={`Open file ${entry.path}`}
        aria-current={selectedPath === entry.path ? "true" : undefined}
        onClick={() => onSelectFile(entry.path)}
      >
        <span className={`file-icon ${cls}`}>
          <Icon size={15} />
        </span>
        <span className="entry-name">{entry.name}</span>
        {isChanged ? <span className="changed-dot" title="Changed in git working tree" /> : null}
        {entry.size !== undefined ? <span className="file-size">{entry.size} B</span> : null}
      </button>
    );
  };

  const renderEntries = (dirPath: string, depth: number) => {
    const entries = tree.dirs[dirPath];
    if (!entries) {
      return tree.loading.has(dirPath) ? (
        <li className="muted small">Loading…</li>
      ) : (
        <li className="muted small">Not loaded</li>
      );
    }
    if (entries.length === 0) return <li className="muted small">(empty)</li>;
    return entries.map((entry) => {
      if (entry.type === "dir") {
        const isOpen = tree.expanded.has(entry.path);
        const dirty = dirChanged(entry.path);
        return (
          <li key={entry.path}>
            <button
              type="button"
              aria-expanded={isOpen}
              aria-label={`${isOpen ? "Collapse" : "Expand"} folder ${entry.path}`}
              onClick={() => onToggleDir(entry.path)}
            >
              <span className="chev">
                {isOpen ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
              </span>
              <span className="dir-icon">
                <IconFolder size={15} />
              </span>
              <span className="entry-name">{entry.name}/</span>
              {dirty ? <span className="changed-dot" title="Contains changed files" /> : null}
            </button>
            {isOpen ? <ul className="tree">{renderEntries(entry.path, depth + 1)}</ul> : null}
          </li>
        );
      }
      return <li key={entry.path}>{renderFileButton(entry)}</li>;
    });
  };

  /** Flat list of every already-loaded file whose path matches the filter. */
  const renderFilterResults = (q: string) => {
    const needle = q.trim().toLowerCase();
    const matches: IpcDirEntry[] = [];
    for (const entries of Object.values(tree.dirs)) {
      for (const entry of entries) {
        if (entry.type === "file" && entry.path.toLowerCase().includes(needle)) {
          matches.push(entry);
        }
      }
    }
    matches.sort((a, b) => a.path.localeCompare(b.path));
    if (matches.length === 0) {
      return <div className="empty">No loaded files match “{q.trim()}”.</div>;
    }
    return (
      <ul className="flat-results">
        {matches.map((entry) => (
          <li key={entry.path} className="tree">
            {renderFileButton(entry)}
          </li>
        ))}
      </ul>
    );
  };

  return (
    <aside className="sidebar" aria-label="Workspace">
      <div className="sidebar-top">
        <button type="button" className="primary open-folder" onClick={onPickWorkspace}>
          <IconFolderOpen size={16} />
          Open folder…
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={onRefresh}
          disabled={!workspace}
          aria-label="Refresh tree and git status"
          title="Refresh"
        >
          <IconRefresh size={15} />
        </button>
      </div>
      {workspace ? (
        <>
          <p className="small muted ws-root" title={workspace.root}>
            {workspace.root}
          </p>
          <p className="git-line">
            <IconGitBranch size={14} />
            <span>
              {git === null
                ? "Git status: not loaded"
                : git.isRepo
                  ? `Git: branch ${git.branch ?? "?"} — ${git.clean ? "clean" : `${git.entries.length} changed file(s)`}`
                  : "Git: not a repository"}
            </span>
          </p>
          <div className="ws-actions">
            <button
              type="button"
              onClick={onCheckpoint}
              aria-label="Create a checkpoint of the workspace"
            >
              <IconSnapshot size={15} />
              Create checkpoint
            </button>
          </div>
          <h2 className="section-title">Files</h2>
          <div className="sidebar-search">
            <IconSearch size={14} />
            <input
              type="text"
              aria-label="Filter files"
              placeholder="Filter files…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {query.trim() !== "" ? (
            renderFilterResults(query)
          ) : (
            <ul className="tree root">{renderEntries("", 0)}</ul>
          )}
        </>
      ) : (
        <div className="empty">
          <span className="empty-icon">
            <IconFolderOpen size={30} />
          </span>
          No workspace open.
          <br />
          Choose a project folder to begin.
        </div>
      )}
    </aside>
  );
}
