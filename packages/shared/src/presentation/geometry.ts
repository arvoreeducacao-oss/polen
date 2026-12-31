import {
  DeckError,
  deckLayoutItemCount,
  deckSlideHeight,
  deckSlidePieces,
  deckSlideWidth,
  type DeckFrame,
  type DeckPieceId,
  type DeckSlide,
} from "./deck.ts";

export const deckAlignEdges = ["left", "center", "right", "top", "middle", "bottom"] as const;
export type DeckAlignEdge = (typeof deckAlignEdges)[number];

export type DeckAxis = "x" | "y";

const margin = 96;
const contentWidth = deckSlideWidth - margin * 2;
const contentTop = 276;
const contentHeight = 340;
const halfWidth = 520;

export function deckFramesBounds(frames: readonly DeckFrame[]): DeckFrame {
  const left = Math.min(...frames.map((frame) => frame.x));
  const top = Math.min(...frames.map((frame) => frame.y));
  const right = Math.max(...frames.map((frame) => frame.x + frame.w));
  const bottom = Math.max(...frames.map((frame) => frame.y + frame.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
}

function itemSlots(slide: DeckSlide): number {
  const capacity = deckLayoutItemCount[slide.layout] ?? 0;
  if (slide.layout === "two_columns" || slide.layout === "three_columns") return capacity;
  return Math.max(1, Math.min(slide.items.length, capacity));
}

function columnFrame(slot: number, count: number, gap: number): DeckFrame {
  const width = (contentWidth - gap * (count - 1)) / count;
  return { x: margin + slot * (width + gap), y: contentTop, w: width, h: contentHeight };
}

function itemFrame(slide: DeckSlide, slot: number): DeckFrame {
  const count = itemSlots(slide);
  switch (slide.layout) {
    case "two_columns":
      return columnFrame(slot, count, 64);
    case "three_columns": {
      const card = columnFrame(slot, count, 28);
      return deckFramesBounds([
        card,
        { x: card.x + 28, y: contentTop + 28, w: 44, h: 44 },
        { x: card.x + 28, y: contentTop + 92, w: card.w - 56, h: contentHeight - 116 },
      ]);
    }
    case "big_numbers": {
      const gap = 40;
      const width = (contentWidth - gap * (count - 1)) / count;
      return { x: margin + slot * (width + gap), y: contentTop + 24, w: width, h: 300 };
    }
    case "timeline": {
      const step = contentWidth / count;
      const x = margin + slot * step;
      return deckFramesBounds([
        { x, y: 308, w: 22, h: 22 },
        { x, y: 352, w: step - 24, h: 264 },
      ]);
    }
    default:
      throw new DeckError(`A ${slide.layout} slide has no items.`);
  }
}

export function deckPieceFrame(slide: DeckSlide, piece: DeckPieceId): DeckFrame {
  const content: DeckFrame = { x: margin, y: contentTop, w: contentWidth, h: contentHeight };
  switch (piece) {
    case "heading":
      return { x: margin, y: 48, w: slide.layout === "image_text" ? halfWidth : contentWidth, h: 204 };
    case "cover":
      return { x: margin, y: 96, w: contentWidth, h: 528 };
    case "body":
      return slide.layout === "image_text" ? { ...content, w: halfWidth } : content;
    case "quote":
      return deckFramesBounds([
        { x: margin - 6, y: 72, w: 200, h: 130 },
        { x: margin, y: 190, w: contentWidth, h: 420 },
      ]);
    case "image":
      return { x: deckSlideWidth - margin - halfWidth, y: 72, w: halfWidth, h: 544 };
    case "table":
    case "chart":
      return content;
    case "rule":
      return { x: margin, y: 318, w: contentWidth, h: 3 };
    default:
      return itemFrame(slide, Number(piece.slice("items.".length)) - 1);
  }
}

function isPieceOf(slide: DeckSlide, target: string): target is DeckPieceId {
  return (deckSlidePieces(slide) as string[]).includes(target);
}

export function deckTargetFrame(slide: DeckSlide, target: string): DeckFrame {
  const element = slide.elements.find((item) => item.id === target);
  if (element) return element.frame;
  if (!isPieceOf(slide, target)) {
    throw new DeckError(`This slide has no piece or element ${target}. The outline lists them.`);
  }
  return slide.placements[target]?.frame ?? deckPieceFrame(slide, target);
}

export function roundDeckFrame(frame: DeckFrame): DeckFrame {
  return { x: Math.round(frame.x), y: Math.round(frame.y), w: Math.round(frame.w), h: Math.round(frame.h) };
}

export function alignDeckFrames(frames: DeckFrame[], edge: DeckAlignEdge): DeckFrame[] {
  const reference: DeckFrame =
    frames.length === 1 ? { x: 0, y: 0, w: deckSlideWidth, h: deckSlideHeight } : deckFramesBounds(frames);
  return frames.map((frame) => {
    switch (edge) {
      case "left":
        return { ...frame, x: reference.x };
      case "center":
        return { ...frame, x: reference.x + (reference.w - frame.w) / 2 };
      case "right":
        return { ...frame, x: reference.x + reference.w - frame.w };
      case "top":
        return { ...frame, y: reference.y };
      case "middle":
        return { ...frame, y: reference.y + (reference.h - frame.h) / 2 };
      case "bottom":
        return { ...frame, y: reference.y + reference.h - frame.h };
    }
  });
}

export function distributeDeckFrames(frames: DeckFrame[], axis: DeckAxis): DeckFrame[] {
  if (frames.length < 3) return frames;
  const order = frames.map((frame, index) => ({ frame, index })).sort((a, b) => a.frame[axis] - b.frame[axis]);
  const size = axis === "x" ? "w" : "h";
  const first = order[0]!.frame;
  const last = order[order.length - 1]!.frame;
  const total = order.reduce((sum, entry) => sum + entry.frame[size], 0);
  const gap = (last[axis] + last[size] - first[axis] - total) / (order.length - 1);
  const result = [...frames];
  let cursor = first[axis];
  for (const entry of order) {
    result[entry.index] = { ...entry.frame, [axis]: cursor };
    cursor += entry.frame[size] + gap;
  }
  return result;
}

export function sameSizeDeckFrames(frames: DeckFrame[]): DeckFrame[] {
  const first = frames[0];
  if (!first) return frames;
  return frames.map((frame) => ({ ...frame, w: first.w, h: first.h }));
}
