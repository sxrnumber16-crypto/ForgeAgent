import type { z } from "zod";
import { toForgeError } from "../shared/errors.js";
import type { ApprovalHandler, RiskClass } from "../policy/policy.js";
import type { ForgeStore } from "../storage/db.js";
import type { Workspace } from "../workspace/workspace.js";
import type { ProposalStore } from "./proposals.js";

/** What the load_skill tool needs: where the bundled skills live and
 * which of them the user has disabled in Settings → Skills. */
export interface SkillsContext {
  /** Directory holding one <skill-name>/SKILL.md folder per skill. */
  dir: string;
  /** Skill names the user disabled; hidden from the model entirely. */
  disabled: ReadonlySet<string>;
}

export interface ToolContext {
  workspace: Workspace;
  store: ForgeStore;
  sessionId: string;
  approvals: ApprovalHandler;
  proposals: ProposalStore;
  /**
   * Cancellation for the current run, when the caller supplies one (the
   * agent loop wires its run signal through here). Long-running tools such
   * as run_command honour it through the same kill path as their timeout.
   */
  signal?: AbortSignal;
  /**
   * Smart approval policy inputs (v1.2). Absent means the default policy
   * (non-strict). When `strictApprovals` is on, every edit and command
   * asks, restoring the v1.0–v1.1 behaviour.
   */
  policy?: { strictApprovals?: boolean };
  /** Bundled-skills wiring for the load_skill tool and the system prompt. */
  skills?: SkillsContext;
}

/** Structured result returned by every tool call — tools never throw to callers. */
export type ToolResult<T = unknown> =
  { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

export interface Tool<I = never, O = unknown> {
  name: string;
  description: string;
  risk: RiskClass;
  /** Strict zod schema; unknown keys are rejected. */
  schema: z.ZodType<I>;
  /** Hand-written JSON Schema mirror of `schema`, for provider tool definitions. */
  parameters: Record<string, unknown>;
  execute(ctx: ToolContext, input: I): Promise<O>;
}

export function ok<T>(data: T): ToolResult<T> {
  return { ok: true, data };
}

export function fail(code: string, message: string): ToolResult<never> {
  return { ok: false, error: { code, message } };
}

/**
 * The single entry point for running a tool: validates input against the
 * strict schema, executes, converts any thrown ForgeError into a structured
 * result, and records an audit event for every call — success, failure, and
 * invalid input alike.
 */
export async function runTool(
  tool: Tool<never, unknown>,
  ctx: ToolContext,
  rawInput: unknown,
): Promise<ToolResult> {
  const parsed = tool.schema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    ctx.store.recordAudit({
      sessionId: ctx.sessionId,
      kind: "tool_call",
      tool: tool.name,
      summary: `${tool.name} rejected: invalid input`,
      ok: false,
    });
    return fail("INVALID_INPUT", `Invalid input for ${tool.name}: ${message}`);
  }
  try {
    const data = await tool.execute(ctx, parsed.data as never);
    ctx.store.recordAudit({
      sessionId: ctx.sessionId,
      kind: "tool_call",
      tool: tool.name,
      summary: `${tool.name} succeeded`,
      ok: true,
    });
    return ok(data);
  } catch (err) {
    const fe = toForgeError(err);
    ctx.store.recordAudit({
      sessionId: ctx.sessionId,
      kind: "tool_call",
      tool: tool.name,
      summary: `${tool.name} failed: ${fe.code}`,
      ok: false,
      detail: { code: fe.code },
    });
    return fail(fe.code, fe.message);
  }
}
