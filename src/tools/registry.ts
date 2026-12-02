import type { ToolDefinition } from "../providers/types.js";
import { applyFileEditTool } from "./apply-file-edit.js";
import { createCheckpointTool } from "./create-checkpoint.js";
import { getGitDiffTool } from "./get-git-diff.js";
import { getGitStatusTool } from "./get-git-status.js";
import { listFilesTool } from "./list-files.js";
import { loadSkillTool } from "./load-skill.js";
import { proposeFileEditTool } from "./propose-file-edit.js";
import { readFileTool } from "./read-file.js";
import { readProjectManifestTool } from "./read-project-manifest.js";
import { requestUserApprovalTool } from "./request-user-approval.js";
import { runCommandTool } from "./run-command.js";
import { searchFilesTool } from "./search-files.js";
import { showDiffTool } from "./show-diff.js";
import type { Tool } from "./types.js";

/** The 12 PRD tools plus load_skill (v1.2, tool #13). */
export const ALL_TOOLS: Array<Tool<never, unknown>> = [
  listFilesTool as Tool<never, unknown>,
  readFileTool as Tool<never, unknown>,
  searchFilesTool as Tool<never, unknown>,
  readProjectManifestTool as Tool<never, unknown>,
  proposeFileEditTool as Tool<never, unknown>,
  applyFileEditTool as Tool<never, unknown>,
  showDiffTool as Tool<never, unknown>,
  runCommandTool as Tool<never, unknown>,
  getGitStatusTool as Tool<never, unknown>,
  getGitDiffTool as Tool<never, unknown>,
  createCheckpointTool as Tool<never, unknown>,
  requestUserApprovalTool as Tool<never, unknown>,
  loadSkillTool as Tool<never, unknown>,
];

export function getTool(name: string): Tool<never, unknown> | undefined {
  return ALL_TOOLS.find((t) => t.name === name);
}

export function toolDefinitions(): ToolDefinition[] {
  return ALL_TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  }));
}
