import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { cellRangesOf } from "./id-cells.ts";

export type FindQuery = { text: string; matchCase: boolean };

export type FoundText = {
  from: number;
  to: number;
  blockId: string | null;
  ordinal: number;
  kept: boolean;
  boxed: boolean;
};

export type HiddenRows = ReadonlyMap<string, ReadonlySet<number>>;
export type DateText = (value: string) => string;
export type FoundTexts = { found: FoundText[]; outOfSight: number };

type Piece = { at: number; length: number; from: number; size: number; whole: boolean; kept: boolean; boxed: boolean };
type TextIndex = { text: string; lower: string; pieces: Piece[] };

const gap = "\ufffc";
const unseenMarks = new Set(["check", "imageFile"]);
const writtenColumns = new Set(["text", "number", "link"]);

export const noHiddenRows: HiddenRows = new Map();

export function sameHiddenRows(one: HiddenRows, other: HiddenRows): boolean {
  if (one.size !== other.size) return false;
  return [...one].every(([id, rows]) => {
    const against = other.get(id);
    return against?.size === rows.size && [...rows].every((row) => against.has(row));
  });
}

function lowered(text: string): string {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  return Array.from({ length: text.length }, (_, index) => {
    const unit = text.charAt(index);
    const folded = unit.toLowerCase();
    return folded.length === 1 ? folded : unit;
  }).join("");
}

function mentionText(mention: ProseMirrorNode): string {
  const { name, variant } = mention.attrs as { name?: unknown; variant?: unknown };
  if (typeof name !== "string" || !name) return gap;
  return variant === "person" ? name : `@${name}`;
}

function indexOfText(block: ProseMirrorNode, dateText: DateText): TextIndex {
  const pieces: Piece[] = [];
  let text = "";
  const add = (shown: string, from: number, size: number, rest: Partial<Piece> = {}) => {
    pieces.push({
      at: text.length,
      length: shown.length,
      from,
      size,
      whole: false,
      kept: false,
      boxed: false,
      ...rest,
    });
    text += shown;
  };
  block.forEach((child, offset) => {
    if (child.type.name === "mention") {
      add(mentionText(child), offset, child.nodeSize, { whole: true, kept: true });
      return;
    }
    const names = new Set(child.marks.map((mark) => mark.type.name));
    if (!child.isText || [...unseenMarks].some((name) => names.has(name))) {
      add(gap, offset, child.nodeSize, { whole: true, kept: true });
      return;
    }
    if (names.has("date")) {
      add(dateText(child.text ?? ""), offset, child.nodeSize, { whole: true, kept: true, boxed: true });
      return;
    }
    add(child.text ?? "", offset, child.nodeSize, { kept: names.has("option") });
  });
  return { text, lower: lowered(text), pieces };
}

const indexes = new WeakMap<DateText, WeakMap<ProseMirrorNode, TextIndex>>();

function textIndexOf(block: ProseMirrorNode, dateText: DateText): TextIndex {
  let known = indexes.get(dateText);
  if (!known) {
    known = new WeakMap();
    indexes.set(dateText, known);
  }
  const cached = known.get(block);
  if (cached) return cached;
  const index = indexOfText(block, dateText);
  known.set(block, index);
  return index;
}

type Spot = { from: number; to: number; kept: boolean; boxed: boolean };

function spotsIn(index: TextIndex, query: FindQuery): Spot[] {
  const wanted = query.matchCase ? query.text : lowered(query.text);
  const searched = query.matchCase ? index.text : index.lower;
  const spots: Spot[] = [];
  let first = 0;
  for (let at = searched.indexOf(wanted); at >= 0; at = searched.indexOf(wanted, at + wanted.length)) {
    const end = at + wanted.length;
    while (first < index.pieces.length) {
      const piece = index.pieces[first];
      if (!piece || piece.at + piece.length > at) break;
      first += 1;
    }
    const covered: Piece[] = [];
    for (let each = first; each < index.pieces.length; each += 1) {
      const piece = index.pieces[each];
      if (!piece || piece.at >= end) break;
      covered.push(piece);
    }
    const head = covered[0];
    const tail = covered.at(-1);
    if (!head || !tail) continue;
    const spot = {
      from: head.whole ? head.from : head.from + (at - head.at),
      to: tail.whole ? tail.from + tail.size : tail.from + (end - tail.at),
      kept: covered.some((piece) => piece.kept),
      boxed: covered.some((piece) => piece.boxed),
    };
    if (spots.at(-1)?.from !== spot.from) spots.push(spot);
  }
  return spots;
}

export function findInDocument(
  doc: ProseMirrorNode,
  query: FindQuery,
  dateText: DateText,
  hidden: HiddenRows = noHiddenRows,
): FoundTexts {
  const found: FoundText[] = [];
  let outOfSight = 0;
  if (!query.text) return { found, outOfSight };
  const pickedCells = new Set(
    cellRangesOf(doc, (columnType) => !writtenColumns.has(columnType)).map(({ from }) => from),
  );
  const ordinals = new Map<string | null, number>();
  const visit = (node: ProseMirrorNode, start: number, blockId: string | null, kept: boolean, unseen: boolean) => {
    node.forEach((child, offset, index) => {
      const at = start + offset;
      if (child.isTextblock) {
        const spots = spotsIn(textIndexOf(child, dateText), query);
        if (unseen) {
          outOfSight += spots.length;
          return;
        }
        for (const spot of spots) {
          const ordinal = ordinals.get(blockId) ?? 0;
          ordinals.set(blockId, ordinal + 1);
          found.push({
            ...spot,
            from: at + 1 + spot.from,
            to: at + 1 + spot.to,
            kept: kept || spot.kept,
            blockId,
            ordinal,
          });
        }
        return;
      }
      if (child.isLeaf) return;
      const id = typeof child.attrs.id === "string" ? child.attrs.id : blockId;
      const rowUnseen =
        unseen || (node.type.name === "table" && blockId !== null && hidden.get(blockId)?.has(index) === true);
      visit(child, at + 1, id, kept || pickedCells.has(at), rowUnseen);
    });
  };
  visit(doc, 0, null, false, false);
  return { found, outOfSight };
}
