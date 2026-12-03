import { useState } from "react";
import type { QuestionRequestPush } from "../shared/ipc-types";
import { IconHelp, IconSend, IconX } from "./icons";

/**
 * A pending ask_user question (v1.3), anchored above the composer like
 * the approval card. Choosing an option or sending a typed answer
 * returns it as the tool result; Cancel cancels the whole run (the
 * same semantics as cancelling an approval-gated run).
 */
export function QuestionCard({
  request,
  onRespond,
}: {
  request: QuestionRequestPush;
  onRespond: (questionId: string, answer: string | null) => void;
}) {
  const [freeText, setFreeText] = useState("");
  return (
    <section className="question-card" aria-label={`Question: ${request.question}`}>
      <div className="approval-head">
        <span className="approval-shield">
          <IconHelp size={18} />
        </span>
        <div>
          <h3>The agent is asking</h3>
          <div className="approval-tool mono">ask_user</div>
        </div>
        <span className="risk-pill standard">QUESTION</span>
      </div>
      <div className="approval-summary">{request.question}</div>
      {request.options && request.options.length > 0 ? (
        <div className="question-options">
          {request.options.map((option) => (
            <button
              key={option}
              type="button"
              aria-label={`Answer: ${option}`}
              onClick={() => onRespond(request.questionId, option)}
            >
              {option}
            </button>
          ))}
        </div>
      ) : null}
      {request.allowFreeText ? (
        <div className="question-freetext">
          <input
            aria-label="Type your answer"
            placeholder="Type your answer…"
            value={freeText}
            onChange={(e) => setFreeText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && freeText.trim()) {
                e.preventDefault();
                onRespond(request.questionId, freeText.trim());
              }
            }}
          />
          <button
            type="button"
            className="primary"
            disabled={freeText.trim() === ""}
            aria-label="Send answer"
            onClick={() => onRespond(request.questionId, freeText.trim())}
          >
            <IconSend size={14} />
            Send
          </button>
        </div>
      ) : null}
      <div className="actions">
        <button
          type="button"
          className="danger-outline"
          aria-label="Cancel the run"
          onClick={() => onRespond(request.questionId, null)}
        >
          <IconX size={15} />
          Cancel run
        </button>
      </div>
    </section>
  );
}
