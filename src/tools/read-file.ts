import { z } from "zod";
import { LIMITS } from "../shared/limits.js";
import type { Tool } from "./types.js";

const schema = z
  .object({
    path: z.string().min(1).max(500),
    maxBytes: z
      .number()
      .int()
      .min(1)
      .max(LIMITS.maxReadBytes * 4)
      .optional(),
  })
  .strict();

type Input = z.infer<typeof schema>;

export const readFileTool: Tool<Input, unknown> = {
  name: "read_file",
  description:
    "Read a text file inside the workspace. Size-capped; secret files and binary files are refused.",
  risk: "read",
  schema,
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Workspace-relative file path" },
      maxBytes: { type: "integer", minimum: 1 },
    },
    required: ["path"],
    additionalProperties: false,
  },
  async execute(ctx, input) {
    return ctx.workspace.readFile(input.path, input.maxBytes);
  },
};
