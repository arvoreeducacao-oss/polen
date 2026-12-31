import type { DesignCommentsOnly } from "../../screens/drive/design-comment-filter.ts";
import {
  blockPlaceOf,
  boardPlaceOf,
  cellPlaceOf,
  passageQuoteOf,
  slidePlaceOf,
  type CommentThread,
} from "../../screens/drive/comment-threads.ts";
import {
  designThreadsIn,
  rowGoneFrom,
  type CommentPlaces,
  type DesignCommentsView,
} from "../../screens/drive/design-comments.tsx";

export type CommentChoice = DesignCommentsView | DesignCommentsOnly;

export function onlyOf(choice: CommentChoice): DesignCommentsOnly | null {
  return choice === "mentions" || choice === "mine" ? choice : null;
}

export function viewOf(choice: CommentChoice): DesignCommentsView | null {
  return choice === "open" || choice === "resolved" ? choice : null;
}

export type CommentLists = Record<DesignCommentsView, CommentThread[]>;

export function commentLists(
  threads: readonly CommentThread[],
  choice: CommentChoice,
  frameNames: ReadonlyMap<string, string>,
): CommentLists {
  const listed = (view: DesignCommentsView) =>
    choice === view || onlyOf(choice) ? designThreadsIn(threads, view, frameNames) : [];
  return { open: listed("open"), resolved: listed("resolved") };
}

export function leadsToPlace(thread: CommentThread, places: CommentPlaces): boolean {
  const { comment } = thread;
  if (comment.frame) return places.frameNames.has(comment.frame.frame);
  if (comment.block) return blockPlaceOf(comment.block, places.liveBlocks) !== "gone";
  if (comment.slide) return slidePlaceOf(comment.slide, places.liveSlides) !== "gone";
  if (comment.board) return boardPlaceOf(comment.board, places.liveBoardPieces) !== "gone";
  if (comment.cells) return cellPlaceOf(comment.cells, places.liveSheets) !== "gone";
  if (comment.video) return places.liveScenes?.has(comment.video.scene) ?? true;
  if (comment.row) return !rowGoneFrom(thread, places.liveRows);
  return Boolean(comment.film) || Boolean(comment.pagePiece) || passageQuoteOf(comment) !== null;
}

export function quotedWords(thread: CommentThread, places: CommentPlaces): string | null {
  const { block } = thread.comment;
  if (block?.span === "passage" && blockPlaceOf(block, places.liveBlocks) === "live") return block.quote;
  return passageQuoteOf(thread.comment);
}

export function aboutWhole(thread: CommentThread): boolean {
  const { frame, block, slide, board, cells, video, film, row, pagePiece } = thread.comment;
  const placed = frame ?? block ?? slide ?? board ?? cells ?? video ?? film ?? row ?? pagePiece;
  return !placed && passageQuoteOf(thread.comment) === null;
}
