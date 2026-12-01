import { z } from "zod";
import { LIMITS } from "../shared/limits.js";
import type { Tool } from "./types.js";

const schema = z
  .object({
    path: z.string().min(1).max(500).optional(),
    maxEntries: z.number().int().min(1).max(LIMITS.maxListEntries).optional(),
  })
  .strict();

type Input = z.infer<typeof schema>;

export const listFilesTool: Tool<Input, unknown> = {
  name: "list_files",
  description:
    "List files and folders inside the workspace. Excluded directories (.git, node_modules, build, dist, …) and secret files (.env, keys, credentials) are never listed.",
  risk: "read",
  schema,
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "Workspace-relative folder, default '.'" },
      maxEntries: { type: "integer", minimum: 1, maximum: LIMITS.maxListEntries },
    },
    additionalProperties: false,
  },
  async execute(ctx, input) {
    const r = await ctx.workspace.listFiles(input.path ?? ".", input.maxEntries);
    return { root: ctx.workspace.root, entries: r.entries, truncated: r.truncated };
  },
};
