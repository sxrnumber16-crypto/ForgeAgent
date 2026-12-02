import type { IpcDirEntry, IpcGitStatus, WorkspaceInfo } from "../shared/ipc-types";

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
  const changed = new Set((git?.entries ?? []).map((e) => e.path));
  const dirChanged = (dirPath: string): boolean => {
    const prefix = dirPath + "/";
    for (const p of changed) if (p.startsWith(prefix)) return true;
    return false;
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
              <span aria-hidden="true">{isOpen ? "▾" : "▸"}</span>
              <span>{entry.name}/</span>
              {dirty ? (
                <span className="changed-dot" title="Contains changed files">
                  ●
                </span>
              ) : null}
            </button>
            {isOpen ? <ul className="tree">{renderEntries(entry.path, depth + 1)}</ul> : null}
          </li>
        );
      }
      const isChanged = changed.has(entry.path);
      return (
        <li key={entry.path}>
          <button
            type="button"
            aria-label={`Open file ${entry.path}`}
            aria-current={selectedPath === entry.path ? "true" : undefined}
            onClick={() => onSelectFile(entry.path)}
          >
            <span>{entry.name}</span>
            {isChanged ? (
              <span className="changed-dot" title="Changed in git working tree">
                ●
              </span>
            ) : null}
            {entry.size !== undefined ? <span className="file-size">{entry.size} B</span> : null}
          </button>
        </li>
      );
    });
  };

  return (
    <aside className="sidebar" aria-label="Workspace">
      <div className="row">
        <button type="button" className="primary" onClick={onPickWorkspace}>
          Open folder…
        </button>
        <button
          type="button"
          onClick={onRefresh}
          disabled={!workspace}
          aria-label="Refresh tree and git status"
        >
          Refresh
        </button>
      </div>
      {workspace ? (
        <>
          <p className="small muted" title={workspace.root} style={{ wordBreak: "break-all" }}>
            {workspace.root}
          </p>
          <p className="small">
            {git === null
              ? "Git status: not loaded"
              : git.isRepo
                ? `Git: branch ${git.branch ?? "?"} — ${git.clean ? "clean" : `${git.entries.length} changed file(s)`}`
                : "Git: not a repository"}
          </p>
          <div className="row">
            <button
              type="button"
              onClick={onCheckpoint}
              aria-label="Create a checkpoint of the workspace"
            >
              Create checkpoint
            </button>
          </div>
          <h2 className="section-title">Files</h2>
          <ul className="tree root">{renderEntries("", 0)}</ul>
        </>
      ) : (
        <div className="empty">
          No workspace open.
          <br />
          Choose a project folder to begin.
        </div>
      )}
    </aside>
  );
}
