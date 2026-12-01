import { z } from "zod";
import { ForgeError } from "../shared/errors.js";
import type { Tool } from "./types.js";

const schema = z
  .object({
    command: z.string().min(1).max(500),
    args: z.array(z.string().max(500)).max(64).optional(),
  })
  .strict();

type Input = z.infer<typeof schema>;

/**
 * NOT IMPLEMENTED in Milestones 1–2 — by design, and honestly reported.
 * The approval-gated terminal (timeout, output caps, cancellation, risk
 * classification) is Milestone 3 work. This tool exists in the registry so
 * the interface is stable, and it returns a typed NOT_IMPLEMENTED result.
 * Nothing is executed and nothing is simulated.
 */
export const runCommandTool: Tool<Input, unknown> = {
  name: "run_command",
  description:
    "Run a terminal command in the workspace (approval required for every command). NOT IMPLEMENTED YET — arrives in Milestone 3; calling it returns a NOT_IMPLEMENTED error and executes nothing.",
  risk: "execute",
  schema,
  parameters: {
    type: "object",
    properties: {
      command: { type: "string" },
      args: { type: "array", items: { type: "string" } },
    },
    required: ["command"],
    additionalProperties: false,
  },
  async execute() {
    throw new ForgeError(
      "NOT_IMPLEMENTED",
      "run_command is not implemented yet. It arrives in Milestone 3 (approval-gated terminal with timeout, output caps, and cancellation). Nothing was executed.",
    );
  },
};
