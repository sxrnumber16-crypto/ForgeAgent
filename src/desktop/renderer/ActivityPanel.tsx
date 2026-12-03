import type { IpcAuditEvent } from "../shared/ipc-types";
import { IconClock, IconShield, IconTerminal, IconWrench, IconZap, IconInfo } from "./icons";

export interface ActivityItem {
  id: number;
  kind: "tool_call" | "tool_result" | "approval" | "info";
  title: string;
  detail?: string;
  ok?: boolean;
  /** Nested step lines, rendered collapsed (subagent runs, v1.5). */
  children?: string[];
}

function kindIcon(kind: ActivityItem["kind"]) {
  switch (kind) {
    case "tool_call":
      return <IconWrench size={14} />;
    case "tool_result":
      return <IconTerminal size={14} />;
    case "approval":
      return <IconShield size={14} />;
    default:
      return <IconInfo size={14} />;
  }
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
          <span className="empty-icon">
            <IconZap size={26} />
          </span>
          No activity yet. Tool calls, commands, and approvals for a run will appear here as they
          happen.
        </div>
      ) : (
        activity.map((item) => (
          <div key={item.id} className="activity-item">
            <div className="activity-head">
              <span className="kind-icon">{kindIcon(item.kind)}</span>
              {item.ok === undefined ? null : (
                <span className={`status-dot ${item.ok ? "ok" : "fail"}`} />
              )}
              <span className="title">{item.title}</span>
              {item.ok === undefined ? null : item.ok ? (
                <span className="badge ok">ok</span>
              ) : (
                <span className="badge err">failed</span>
              )}
            </div>
            {item.detail ? <pre>{item.detail}</pre> : null}
            {item.children && item.children.length > 0 ? (
              <details className="activity-children">
                <summary className="small muted">Subagent steps ({item.children.length})</summary>
                <ul className="small mono">
                  {item.children.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </details>
            ) : null}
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
        <div className="empty">
          <span className="empty-icon">
            <IconClock size={26} />
          </span>
          No audit events stored yet.
        </div>
      ) : (
        audit.map((ev) => (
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
              {ev.tool ? ` · ${ev.tool}` : ""} · #{ev.id}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
