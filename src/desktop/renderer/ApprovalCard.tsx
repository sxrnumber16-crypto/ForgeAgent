import type { ApprovalRequestPush } from "../shared/ipc-types";
import { DiffView } from "./DiffView";

/**
 * A pending approval from the core, rendered as an explicit decision card.
 * For apply_file_edit the detail IS the unified diff, so approving here is
 * the diff accept control; rejecting discards the proposed write. For
 * run_command the detail shows the exact command, working directory, and
 * risk classification the core computed. Nothing is approved without a
 * click on these buttons — there is no other approval path in the UI.
 */
export function ApprovalCard({
  request,
  onRespond,
}: {
  request: ApprovalRequestPush;
  onRespond: (approvalId: string, approved: boolean) => void;
}) {
  const isEdit = request.tool === "apply_file_edit";
  return (
    <section className="approval-card" aria-label={`Approval requested: ${request.summary}`}>
      <h3>Approval needed — {request.tool}</h3>
      <div>{request.summary}</div>
      {request.detail ? (
        isEdit ? (
          <DiffView diff={request.detail} />
        ) : (
          <pre className="small" style={{ whiteSpace: "pre-wrap" }}>
            {request.detail}
          </pre>
        )
      ) : null}
      <div className="actions">
        <button
          type="button"
          className="primary"
          aria-label={`Approve: ${request.summary}`}
          onClick={() => onRespond(request.approvalId, true)}
        >
          Approve
        </button>
        <button
          type="button"
          className="danger"
          aria-label={`Reject: ${request.summary}`}
          onClick={() => onRespond(request.approvalId, false)}
        >
          Reject
        </button>
      </div>
    </section>
  );
}
