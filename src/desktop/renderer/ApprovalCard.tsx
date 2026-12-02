import type { ApprovalRequestPush } from "../shared/ipc-types";
import { DiffView } from "./DiffView";
import { IconCheck, IconShield, IconShieldAlert, IconX } from "./icons";

/**
 * A pending approval from the core, rendered as an explicit decision card.
 * Since v1.2 the core asks only when the smart approval policy requires
 * it (installs, publishing, outside access, Strict mode, checkpoints).
 * For apply_file_edit the detail IS the unified diff, so approving here
 * is the diff accept control; rejecting discards the proposed write. For
 * run_command the detail shows the exact command, working directory, and
 * risk classification the core computed. For outside_access the detail
 * names the absolute path and whether the access is a read or a write.
 * Nothing asked here is approved without a click on these buttons.
 */
export function ApprovalCard({
  request,
  onRespond,
}: {
  request: ApprovalRequestPush;
  onRespond: (approvalId: string, approved: boolean) => void;
}) {
  const isEdit = request.tool === "apply_file_edit";
  // The core's run_command detail carries its risk classification as a
  // "Risk: standard|elevated" line; the pill is presentation derived from
  // that same text, not a second source of truth.
  const riskMatch = request.detail?.match(/^Risk: (standard|elevated)\b/m);
  const risk = riskMatch ? riskMatch[1] : null;
  const elevated = risk === "elevated";
  const pillLabel =
    request.kind === "outside_access"
      ? "OUTSIDE ACCESS"
      : elevated
        ? "ELEVATED RISK"
        : risk === "standard"
          ? "STANDARD"
          : isEdit
            ? "FILE EDIT"
            : request.tool === "create_checkpoint"
              ? "CHECKPOINT"
              : request.tool.toUpperCase();
  return (
    <section
      className={`approval-card${elevated ? " elevated" : ""}`}
      aria-label={`Approval requested: ${request.summary}`}
    >
      <div className="approval-head">
        <span className="approval-shield">
          {elevated ? <IconShieldAlert size={18} /> : <IconShield size={18} />}
        </span>
        <div>
          <h3>Approval needed</h3>
          <div className="approval-tool mono">{request.tool}</div>
        </div>
        <span className={`risk-pill ${risk ?? "standard"}`}>{pillLabel}</span>
      </div>
      <div className="approval-summary">{request.summary}</div>
      {request.detail ? (
        isEdit ? (
          <DiffView diff={request.detail} />
        ) : (
          <pre className="approval-detail mono">{request.detail}</pre>
        )
      ) : null}
      <div className="actions">
        <button
          type="button"
          className="primary"
          aria-label={`Approve: ${request.summary}`}
          onClick={() => onRespond(request.approvalId, true)}
        >
          <IconCheck size={15} />
          Approve
        </button>
        <button
          type="button"
          className="danger-outline"
          aria-label={`Reject: ${request.summary}`}
          onClick={() => onRespond(request.approvalId, false)}
        >
          <IconX size={15} />
          Reject
        </button>
      </div>
    </section>
  );
}
