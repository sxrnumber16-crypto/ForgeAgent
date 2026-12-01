import { createHash, randomUUID } from "node:crypto";

export interface EditProposal {
  id: string;
  /** Workspace-relative path. */
  path: string;
  isNewFile: boolean;
  /** SHA-256 of the file content the proposal was made against ("" for new files). */
  beforeHash: string;
  before: string;
  after: string;
  diff: string;
  diffTruncated: boolean;
}

export function hashContent(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/**
 * In-memory store of pending edit proposals for one session. A proposal is
 * the unit of approval: propose → show diff → approve → apply, and apply
 * re-checks the file hash so user edits made in between are never
 * overwritten (STALE_PROPOSAL).
 */
export class ProposalStore {
  private readonly map = new Map<string, EditProposal>();

  add(p: Omit<EditProposal, "id">): EditProposal {
    const proposal: EditProposal = { ...p, id: randomUUID() };
    this.map.set(proposal.id, proposal);
    return proposal;
  }

  get(id: string): EditProposal | undefined {
    return this.map.get(id);
  }
}
