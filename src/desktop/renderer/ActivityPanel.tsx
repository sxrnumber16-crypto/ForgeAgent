import type { IpcAuditEvent } from "../shared/ipc-types";

export interface ActivityItem {
  id: number;
  kind: "tool_call" | "tool_result" | "approval" | "info";
  title: string;
  detail?: string;
  ok?: boolean;
}

/**
 * Activity panel: the live stream of the current run (tool calls, command
 * results, approval decisions — all real events pushed from the core) plus
 * the recent persisted audit events from SQLite, refreshable on demand.
 */
export function ActivityPanel({
  activity,
  audit,
  onRefreshAudit,
}: {
  activity: ActivityItem[];
  audit: IpcAuditEvent[];
  onRefreshAudit: () => void;
}) {
  return (
    <div>
      <h2 className="section-title">Current run</h2>
      {activity.length === 0 ? (
        <div className="empty">
          No activity yet. Tool calls, commands, and approvals for a run will appear here as they
          happen.
        </div>
      ) : (
        activity.map((item) => (
          <div key={item.id} className="activity-item">
            <div>
              {item.ok === undefined ? null : item.ok ? (
                <span className="badge ok">ok</span>
              ) : (
                <span className="badge err">failed</span>
              )}{" "}
              {item.title}
            </div>
            {item.detail ? <pre>{item.detail}</pre> : null}
          </div>
        ))
      )}

      <div className="row" style={{ marginTop: 14 }}>
        <h2 className="section-title" style={{ margin: 0, flex: 1 }}>
          Audit trail (stored)
        </h2>
        <button type="button" onClick={onRefreshAudit} aria-label="Refresh audit trail">
          Refresh
        </button>
      </div>
      {audit.length === 0 ? (
        <div className="empty">No audit events stored yet.</div>
      ) : (
        audit.map((ev) => (
          <div key={ev.id} className="audit-item">
            <div>
              {ev.ok ? (
                <span className="badge ok">ok</span>
              ) : (
                <span className="badge err">fail</span>
              )}{" "}
              {ev.summary}
            </div>
            <div className="meta">
              {ev.ts} · {ev.kind}
              {ev.tool ? ` · ${ev.tool}` : ""} · #{ev.id}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
