import { useState } from "react";
import type { IpcSessionInfo, SessionDetail } from "../shared/ipc-types";
import { IconClock } from "./icons";

/**
 * Session history: the sessions and audit events actually stored in the
 * local SQLite database (the store keeps metadata and audit rows, not
 * transcripts — the detail view shows exactly what is stored). History
 * can be cleared, behind an explicit two-step confirm.
 */
export function HistoryPanel({
  sessions,
  detail,
  onSelect,
  onClear,
  onRefresh,
}: {
  sessions: IpcSessionInfo[];
  detail: SessionDetail | null;
  onSelect: (id: string) => void;
  onClear: () => void;
  onRefresh: () => void;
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
              style={{ padding: 0, textAlign: "left" }}
              onClick={() => onSelect(s.id)}
              aria-label={`View session ${s.title ?? s.id}`}
            >
              <strong>{s.title ?? "(untitled)"}</strong>
              <div className="muted small">
                {s.createdAt}
                {s.workspaceRoot ? ` · ${s.workspaceRoot}` : ""}
              </div>
            </button>
          </div>
        ))
      )}

      {detail ? (
        <div>
          <h2 className="section-title">
            Session detail — {detail.session.title ?? detail.session.id}
          </h2>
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
