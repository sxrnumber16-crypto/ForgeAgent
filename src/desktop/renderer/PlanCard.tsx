import { IconCheck, IconList } from "./icons";

export interface PlanItemView {
  text: string;
  status: "pending" | "in_progress" | "done";
}

/**
 * The agent's visible plan checklist (update_plan tool, v1.3). Rendered
 * in the conversation column; the same updates are mirrored as Activity
 * entries. Purely presentational — the state lives in the core session.
 */
export function PlanCard({ items }: { items: PlanItemView[] }) {
  if (items.length === 0) return null;
  const done = items.filter((i) => i.status === "done").length;
  return (
    <section className="plan-card" aria-label="Agent plan">
      <div className="plan-head">
        <span className="kind-icon">
          <IconList size={15} />
        </span>
        <h3>Plan</h3>
        <span className="muted small">
          {done}/{items.length} done
        </span>
      </div>
      <ul className="plan-list">
        {items.map((item, i) => (
          <li key={i} className={`plan-item ${item.status}`}>
            <span className="plan-box" aria-hidden>
              {item.status === "done" ? (
                <IconCheck size={12} />
              ) : item.status === "in_progress" ? (
                "›"
              ) : (
                ""
              )}
            </span>
            <span>{item.text}</span>
            {item.status === "in_progress" ? <span className="badge ok">in progress</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
