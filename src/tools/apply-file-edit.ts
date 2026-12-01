import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { ForgeError } from "../shared/errors.js";
import { hashContent } from "./proposals.js";
import type { Tool } from "./types.js";

const schema = z.object({ proposalId: z.string().min(1) }).strict();

type Input = z.infer<typeof schema>;

/**
 * Applies a stored proposal. This is the ONLY tool that writes file content,
 * and it enforces, in order:
 *  1. The proposal exists.
 *  2. The file has not changed since the proposal (hash check) — otherwise
 *     STALE_PROPOSAL and nothing is written.
 *  3. An explicit approval decision via the ApprovalHandler, recorded in the
 *     audit log either way. Denial ⇒ APPROVAL_DENIED, file untouched.
 */
export const applyFileEditTool: Tool<Input, unknown> = {
  name: "apply_file_edit",
  description:
    "Apply a previously proposed edit (by proposalId) after explicit user approval. Refuses if the file changed since the proposal.",
  risk: "write",
  schema,
  parameters: {
    type: "object",
    properties: { proposalId: { type: "string" } },
    required: ["proposalId"],
    additionalProperties: false,
  },
  async execute(ctx, input) {
    const p = ctx.proposals.get(input.proposalId);
    if (!p) {
      throw new ForgeError("PROPOSAL_NOT_FOUND", `No proposal with id ${input.proposalId}.`);
    }
    const { abs } = ctx.workspace.resolve(p.path);
    const st = await stat(abs).catch(() => null);
    if (p.isNewFile) {
      if (st) {
        throw new ForgeError(
          "STALE_PROPOSAL",
          `${p.path} was created after the proposal was made; refusing to overwrite it.`,
        );
      }
    } else {
      if (!st) {
        throw new ForgeError(
          "STALE_PROPOSAL",
          `${p.path} was deleted after the proposal was made; refusing to recreate it silently.`,
        );
      }
      const current = (await readFile(abs)).toString("utf8");
      if (hashContent(current) !== p.beforeHash) {
        throw new ForgeError(
          "STALE_PROPOSAL",
          `${p.path} changed after the proposal was made; make a fresh proposal so the new diff can be reviewed.`,
        );
      }
    }

    const approved = await ctx.approvals({
      tool: "apply_file_edit",
      summary: `${p.isNewFile ? "Create" : "Modify"} file ${p.path}`,
      detail: p.diff,
    });
    ctx.store.recordAudit({
      sessionId: ctx.sessionId,
      kind: "approval",
      tool: "apply_file_edit",
      summary: approved ? `Approved edit to ${p.path}` : `Denied edit to ${p.path}`,
      ok: approved,
    });
    if (!approved) {
      throw new ForgeError(
        "APPROVAL_DENIED",
        `The user did not approve the edit to ${p.path}. Nothing was written.`,
      );
    }

    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, p.after, "utf8");
    return { path: p.path, applied: true, isNewFile: p.isNewFile };
  },
};
