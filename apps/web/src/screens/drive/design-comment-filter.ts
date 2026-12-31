import type { DriveComment } from "@polen/shared";
import type { CommentThread } from "./comment-threads.ts";

export type DesignCommentsOnly = "mentions" | "mine";

export type DesignCommentsFilter = { query: string; only: DesignCommentsOnly | null };

export const noDesignCommentsFilter: DesignCommentsFilter = { query: "", only: null };

function writtenBy(comment: DriveComment, personId: string): boolean {
  return !comment.deleted && comment.madeBy !== "ai" && comment.author?.id === personId;
}

function mentions(comment: DriveComment, personId: string): boolean {
  return !comment.deleted && (comment.mentions ?? []).some((mention) => mention.id === personId);
}

function inOrder(thread: CommentThread): DriveComment[] {
  return [thread.comment, ...thread.replies].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function mentionsPerson(thread: CommentThread, personId: string): boolean {
  return inOrder(thread).some((comment) => mentions(comment, personId));
}

export function startedBy(thread: CommentThread, personId: string): boolean {
  return writtenBy(thread.comment, personId);
}

export function waitsOnPerson(thread: CommentThread, personId: string): boolean {
  if (thread.comment.kind === "note" || thread.comment.resolved) return false;
  let waiting = false;
  for (const comment of inOrder(thread)) {
    if (writtenBy(comment, personId)) waiting = false;
    else if (mentions(comment, personId)) waiting = true;
  }
  return waiting;
}

export function waitingOnPerson(threads: readonly CommentThread[], personId: string): number {
  return threads.filter((thread) => waitsOnPerson(thread, personId)).length;
}

export function filtersFor(threads: readonly CommentThread[], personId: string): Record<DesignCommentsOnly, boolean> {
  return {
    mentions: threads.some((thread) => mentionsPerson(thread, personId)),
    mine: threads.some((thread) => startedBy(thread, personId)),
  };
}

export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function designThreadsMatching(
  threads: readonly CommentThread[],
  filter: DesignCommentsFilter,
  personId: string,
  textOf: (thread: CommentThread) => readonly string[],
): CommentThread[] {
  const words = foldText(filter.query).split(/\s+/).filter(Boolean);
  return threads.filter((thread) => {
    if (filter.only === "mentions" && !mentionsPerson(thread, personId)) return false;
    if (filter.only === "mine" && !startedBy(thread, personId)) return false;
    if (words.length === 0) return true;
    const text = foldText(textOf(thread).join("\n"));
    return words.every((word) => text.includes(word));
  });
}
