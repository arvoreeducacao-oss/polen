import type {
  DriveBlockAnchor,
  DriveComment,
  DriveCommentAnchor,
  DriveFrameAnchor,
  DrivePagePassage,
  DrivePagePiece,
  DriveRowAnchor,
  DriveSlideAnchor,
  DriveBoardAnchor,
  DriveBoardPieceKind,
  DriveCellAnchor,
} from "@polen/shared";

export const maxPassageChars = 500;

export type CommentThread = { comment: DriveComment; replies: DriveComment[]; pin: number | null };

export type PassageTarget =
  | { anchor: DriveCommentAnchor }
  | { page: DrivePagePassage }
  | { pagePiece: DrivePagePiece }
  | { row: DriveRowAnchor }
  | { frame: DriveFrameAnchor }
  | { block: DriveBlockAnchor }
  | { slide: DriveSlideAnchor }
  | { board: DriveBoardAnchor }
  | { cells: DriveCellAnchor };

export function quoteOf(
  target: { anchor: DriveCommentAnchor } | { page: DrivePagePassage } | { row: DriveRowAnchor },
): string {
  if ("anchor" in target) return target.anchor.quote;
  return "page" in target ? target.page.quote : target.row.quote;
}

export function rowKeyOf(row: Pick<DriveRowAnchor, "block" | "row">): string {
  return `${row.block}:${row.row}`;
}

export function rowCounts(comments: readonly DriveComment[]): Map<string, number> {
  const rowOfThread = new Map<string, string>();
  for (const comment of comments) {
    if (comment.parentId === null && comment.row) rowOfThread.set(comment.id, rowKeyOf(comment.row));
  }
  const counts = new Map<string, number>();
  for (const comment of comments) {
    const key = rowOfThread.get(comment.parentId ?? comment.id);
    if (!key || comment.deleted) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function passageQuoteOf(comment: DriveComment): string | null {
  return comment.anchor?.quote ?? comment.page?.quote ?? null;
}

export function blockCounts(comments: readonly DriveComment[]): Map<string, number> {
  const blockOfThread = new Map<string, string>();
  for (const comment of comments) {
    if (comment.parentId === null && comment.block && !comment.resolved)
      blockOfThread.set(comment.id, comment.block.block);
  }
  const counts = new Map<string, number>();
  for (const comment of comments) {
    const block = blockOfThread.get(comment.parentId ?? comment.id);
    if (!block || comment.deleted) continue;
    counts.set(block, (counts.get(block) ?? 0) + 1);
  }
  return counts;
}

export type BlockPlace = "live" | "changed" | "gone";

function withoutSpace(text: string): string {
  return text.replace(/\s+/g, "");
}

export function blockPlaceOf(anchor: DriveBlockAnchor, liveBlocks: ReadonlyMap<string, string> | null): BlockPlace {
  if (!liveBlocks) return "live";
  const text = liveBlocks.get(anchor.block);
  if (text === undefined) return "gone";
  if (anchor.span === "passage" && !withoutSpace(text).includes(withoutSpace(anchor.quote))) return "changed";
  return "live";
}

export type LiveSlide = { index: number; pieces: ReadonlyMap<string, SlidePieceKind> };

export type SlidePieceKind =
  "title" | "text" | "quote" | "image" | "table" | "chart" | "line" | "item" | "shape" | "element";

export type SlidePlace = "live" | "pieceGone" | "gone";

export function htmlPieceKey(element: { path: string; selector: string }): string {
  return `${element.path}|${element.selector}`;
}

export function slidePlaceOf(anchor: DriveSlideAnchor, liveSlides: ReadonlyMap<string, LiveSlide> | null): SlidePlace {
  if (!liveSlides) return "live";
  const slide = liveSlides.get(anchor.slide);
  if (!slide) return "gone";
  const { piece } = anchor;
  const key = piece?.id ?? (piece?.element ? htmlPieceKey(piece.element) : undefined);
  if (key !== undefined && !slide.pieces.has(key)) return "pieceGone";
  return "live";
}

export function boardPlaceOf(
  anchor: DriveBoardAnchor,
  livePieces: ReadonlyMap<string, DriveBoardPieceKind> | null,
): "live" | "gone" {
  return !livePieces || livePieces.has(anchor.piece) ? "live" : "gone";
}

export function cellPlaceOf(anchor: DriveCellAnchor, liveSheets: ReadonlyMap<string, string> | null): "live" | "gone" {
  if (anchor.removed) return "gone";
  return !liveSheets || liveSheets.has(anchor.sheet) ? "live" : "gone";
}

export function slideCounts(comments: readonly DriveComment[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const comment of comments) {
    if (comment.parentId !== null || !comment.slide || comment.resolved || comment.deleted) continue;
    counts.set(comment.slide.slide, (counts.get(comment.slide.slide) ?? 0) + 1);
  }
  return counts;
}

export type TextPoint = { segment: number; offset: number };

export function threadsOf(comments: readonly DriveComment[]): CommentThread[] {
  const replies = new Map<string, DriveComment[]>();
  for (const comment of comments) {
    if (comment.parentId === null) continue;
    replies.set(comment.parentId, [...(replies.get(comment.parentId) ?? []), comment]);
  }
  let pins = 0;
  return comments
    .filter((comment) => comment.parentId === null)
    .map((comment) => ({
      comment,
      replies: replies.get(comment.id) ?? [],
      pin:
        comment.kind !== "note" && (passageQuoteOf(comment) !== null || comment.frame || comment.pagePiece)
          ? ++pins
          : null,
    }));
}

function liveThreads(comments: readonly DriveComment[]): CommentThread[] {
  return threadsOf(comments).filter(
    ({ comment, replies }) => comment.kind !== "note" && (!comment.deleted || replies.some((reply) => !reply.deleted)),
  );
}

export function liveCount(comments: readonly DriveComment[]): number {
  return liveThreads(comments).length;
}

export function frameGone(thread: CommentThread, frameNames: ReadonlyMap<string, string>): boolean {
  return frameNames.size > 0 && !!thread.comment.frame && !frameNames.has(thread.comment.frame.frame);
}

export function threadClosed(thread: CommentThread, frameNames: ReadonlyMap<string, string>): boolean {
  return Boolean(thread.comment.resolved) || frameGone(thread, frameNames);
}

export function openCount(
  comments: readonly DriveComment[],
  frameNames: ReadonlyMap<string, string> = new Map(),
): number {
  return liveThreads(comments).filter((thread) => !threadClosed(thread, frameNames)).length;
}

export function passageOf(selected: string): string | null {
  const flat = selected.replace(/\s+/g, " ").trim();
  if (!flat) return null;
  let cut = flat.slice(0, maxPassageChars);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return cut.trim() || null;
}

export function locateQuote(segments: readonly string[], quote: string): { start: TextPoint; end: TextPoint } | null {
  const needle = quote.replace(/\s+/g, "");
  if (!needle) return null;
  const points: TextPoint[] = [];
  let compact = "";
  segments.forEach((text, segment) => {
    for (let offset = 0; offset < text.length; offset++) {
      const char = text.charAt(offset);
      if (/\s/.test(char)) continue;
      compact += char;
      points.push({ segment, offset });
    }
  });
  const at = compact.indexOf(needle);
  if (at === -1) return null;
  const start = points[at];
  const last = points[at + needle.length - 1];
  if (!start || !last) return null;
  return { start, end: { segment: last.segment, offset: last.offset + 1 } };
}
