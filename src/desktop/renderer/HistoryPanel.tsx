import { useState } from "react";
import type { IpcSessionInfo, SessionDetail } from "../shared/ipc-types";
import { IconClock } from "./icons";

/**
 * Session history: the sessions and audit events actually stored in the
 * local SQLite database. Since v1.4 the store also keeps each session's
 * conversation, so a session can be RESUMED — its workspace reopens and
 * the stored messages are restored. Sessions from before v1.4 have no
 * stored messages; their Resume reopens the workspace with the
 * audit-only notice, and the detail view says exactly that. History can
 * be cleared, behind an explicit two-step confirm.
 */
export function HistoryPanel({
  sessions,
  detail,
  onSelect,
  onClear,
  onRefresh,
  onResume,
  onExport,
}: {
  sessions: IpcSessionInfo[];
  detail: SessionDetail | null;
  onSelect: (id: string) => void;
  onClear: () => void;
  onRefresh: () => void;
  onResume: (id: string) => void;
  /** Export a session as Markdown or JSON via the save dialog (v1.6). */
  onExport: (id: string, format: "markdown" | "json") => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div>
      <div className="row">
        <h2 className="section-title" style={{ margin: 0, flex: 1 }}>
          Stored sessions
        </h2>
        <button type="button" onClick={onRefresh} aria-label="Refresh session history">
          Refresh
        </button>
        {confirming ? (
          <>
            <button
              type="button"
              className="danger"
              onClick={() => {
                setConfirming(false);
                onClear();
              }}
              aria-label="Confirm clearing all stored history"
            >
              Confirm clear
            </button>
            <button type="button" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            disabled={sessions.length === 0}
            aria-label="Clear all stored history"
          >
            Clear history
          </button>
        )}
      </div>

      {sessions.length === 0 ? (
        <div className="empty">
          <span className="empty-icon">
            <IconClock size={26} />
          </span>
          No stored sessions yet. Opening a workspace starts a session; its audit events are stored
          locally.
        </div>
      ) : (
        sessions.map((s) => (
          <div key={s.id} className="session-item">
            <button
              type="button"
              className="ghost"
              style={{ padding: 0, textAlign: "left", flex: 1 }}
              onClick={() => onSelect(s.id)}
              aria-label={`View session ${s.title ?? s.id}`}
            >
              <strong>{s.title ?? "(untitled)"}</strong>
              <div className="muted small">
                {s.createdAt}
                {s.workspaceRoot ? ` · ${s.workspaceRoot}` : ""}
              </div>
            </button>
            <button
              type="button"
              className="small-btn"
              onClick={() => onExport(s.id, "markdown")}
              aria-label={`Export session ${s.title ?? s.id} as Markdown`}
              title="Export this session's conversation + tool summary as Markdown (save dialog)"
            >
              Export .md
            </button>
            <button
              type="button"
              className="small-btn"
              onClick={() => onExport(s.id, "json")}
              aria-label={`Export session ${s.title ?? s.id} as JSON`}
              title="Export this session as structured JSON (save dialog)"
            >
              Export .json
            </button>
            {s.workspaceRoot ? (
              <button
                type="button"
                className="small-btn"
                onClick={() => onResume(s.id)}
                aria-label={`Resume session ${s.title ?? s.id}`}
                title={
                  s.hasMessages
                    ? "Reopen this session's workspace and restore its conversation"
                    : "Reopen this session's workspace (no stored conversation — audit history only)"
                }
              >
                Resume
              </button>
            ) : null}
          </div>
        ))
      )}

      {detail ? (
        <div>
          <h2 className="section-title">
            Session detail — {detail.session.title ?? detail.session.id}
          </h2>
          {detail.hasMessages ? (
            <p className="small muted">
              This session has a stored conversation — Resume restores it and continues in the same
              session.
            </p>
          ) : (
            <p className="small muted">
              No stored conversation for this session (it predates v1.4 message storage) — only the
              audit trail below exists. Resume reopens its workspace with a fresh conversation.
            </p>
          )}
          {detail.events.length === 0 ? (
            <div className="empty">This session has no stored audit events.</div>
          ) : (
            detail.events.map((ev) => (
              <div key={ev.id} className="audit-item">
                <div className="summary-row">
                  <span className={`status-dot ${ev.ok ? "ok" : "fail"}`} />
                  <span>{ev.summary}</span>
                  {ev.ok ? (
                    <span className="badge ok">ok</span>
                  ) : (
                    <span className="badge err">fail</span>
                  )}
                </div>
                <div className="meta">
                  {ev.ts} · {ev.kind}
                  {ev.tool ? ` · ${ev.tool}` : ""}
                </div>
                {ev.detail ? <pre>{ev.detail}</pre> : null}
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
