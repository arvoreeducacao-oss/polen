import { classifyCommand } from "./policy.ts";
import type { CodeSessionRow } from "./schema.ts";

export function worktreePending(row: Pick<CodeSessionRow, "isGit" | "worktree" | "baseCommit">): boolean {
  return row.isGit && !row.worktree && row.baseCommit === null;
}

export function commandChangesFiles(command: string): boolean {
  const verdict = classifyCommand(command);
  return verdict.risk !== "read" || verdict.redirects;
}
