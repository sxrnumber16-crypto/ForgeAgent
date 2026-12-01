import { z } from "zod";
import { ForgeError } from "../shared/errors.js";
import type { Tool } from "./types.js";

const schema = z.object({ message: z.string().min(1).max(200).optional() }).strict();

type Input = z.infer<typeof schema>;

/**
 * NOT IMPLEMENTED in Milestones 1–2 — by design, and honestly reported.
 * Checkpoints (git-backed recovery points before broad changes) arrive in
 * Milestone 3 together with the terminal/git write tooling, approval-gated.
 * Calling this returns a typed NOT_IMPLEMENTED result; nothing is created
 * and nothing is simulated.
 */
export const createCheckpointTool: Tool<Input, unknown> = {
  name: "create_checkpoint",
  description:
    "Create a recovery checkpoint before substantial edits. NOT IMPLEMENTED YET — arrives in Milestone 3; calling it returns a NOT_IMPLEMENTED error and creates nothing.",
  risk: "write",
  schema,
  parameters: {
    type: "object",
    properties: { message: { type: "string" } },
    additionalProperties: false,
  },
  async execute() {
    throw new ForgeError(
      "NOT_IMPLEMENTED",
      "create_checkpoint is not implemented yet. It arrives in Milestone 3. Nothing was created.",
    );
  },
};
