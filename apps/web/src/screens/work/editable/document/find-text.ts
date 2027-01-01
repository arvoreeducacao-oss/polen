import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { cellRangesOf } from "./id-cells.ts";
import { mentionText } from "./mention-text.ts";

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
type ComposedText = { text: string; places: number[] | null };
type TextIndex = ComposedText & { lower: string; plain: string; plainLower: string; pieces: Piece[] };

const gap = "\ufffc";
const accented = /[\u00c0-\u024f\u1e00-\u1eff]/g;
const looseAccents = /[\u0300-\u036f]+/g;
const letterWithLooseAccents = /[^\u0300-\u036f]?[\u0300-\u036f]*/gu;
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

function unaccented(text: string): string {
  return text.replace(accented, (letter) => letter.normalize("NFD").charAt(0));
}

function composed(text: string): ComposedText {
  if (text.search(looseAccents) < 0) return { text, places: null };
  const places: number[] = [];
  let joined = "";
  for (const { 0: letter, index } of text.matchAll(letterWithLooseAccents)) {
    const whole = letter.normalize("NFC").replace(looseAccents, "");
    for (let unit = 0; unit < whole.length; unit += 1) places.push(index + unit);
    joined += whole;
  }
  places.push(text.length);
  return { text: joined, places };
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
      add(mentionText(child) || gap, offset, child.nodeSize, { whole: true, kept: true });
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
  const whole = composed(text);
  const lower = lowered(whole.text);
  return { ...whole, lower, plain: unaccented(whole.text), plainLower: unaccented(lower), pieces };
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

function placesOf(text: string, wanted: string, isRight: (at: number) => boolean): number[] {
  const places: number[] = [];
  if (!wanted) return places;
  let at = text.indexOf(wanted);
  while (at >= 0) {
    const right = isRight(at);
    if (right) places.push(at);
    at = text.indexOf(wanted, at + (right ? wanted.length : 1));
  }
  return places;
}

function wordsIn(index: TextIndex, query: FindQuery): { at: number; end: number }[] {
  const typed = composed(query.text).text;
  const wanted = query.matchCase ? typed : lowered(typed);
  const plain = unaccented(wanted);
  const written = query.matchCase ? index.text : index.lower;
  const accents = Array.from(wanted.matchAll(accented), (match) => match.index);
  const sameAccents = (at: number) => accents.every((each) => written[at + each] === wanted[each]);
  const placeOf = (at: number) => index.places?.[at] ?? at;
  return placesOf(query.matchCase ? index.plain : index.plainLower, plain, sameAccents).map((at) => ({
    at: placeOf(at),
    end: placeOf(at + plain.length),
  }));
}

function spotsIn(index: TextIndex, query: FindQuery): Spot[] {
  const spots: Spot[] = [];
  let first = 0;
  for (const { at, end } of wordsIn(index, query)) {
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
