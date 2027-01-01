import { createExtension } from "@blocknote/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  findInDocument,
  noHiddenRows,
  type DateText,
  type FindQuery,
  type FoundText,
  type HiddenRows,
} from "./find-text.ts";

export type FindState = {
  query: FindQuery;
  hidden: HiddenRows;
  dateText: DateText;
  found: readonly FoundText[];
  outOfSight: number;
  current: number;
  from: number;
  marks: DecorationSet;
  painted: DecorationSet;
};

type FindAction =
  | { type: "search"; query: FindQuery; from: number; dateText: DateText }
  | { type: "step"; current: number }
  | { type: "continue"; from: number }
  | { type: "hide"; hidden: HiddenRows }
  | { type: "stop" };

const foundClass = "document-found";
export const currentFoundClass = "document-found-on";
const asStored: DateText = (value) => value;

const nothing: FindState = {
  query: { text: "", matchCase: false },
  hidden: noHiddenRows,
  dateText: asStored,
  found: [],
  outOfSight: 0,
  current: -1,
  from: 0,
  marks: DecorationSet.empty,
  painted: DecorationSet.empty,
};

export const findKey = new PluginKey<FindState>("documentFind");

export function findStateOf(state: EditorState): FindState {
  return findKey.getState(state) ?? nothing;
}

function markOf(doc: ProseMirrorNode, text: FoundText, className: string): Decoration {
  if (!text.boxed) return Decoration.inline(text.from, text.to, { class: className });
  const at = doc.resolve(text.from);
  return Decoration.node(at.before(), at.after(), { class: className });
}

function painted(doc: ProseMirrorNode, state: FindState): DecorationSet {
  const text = state.found[state.current];
  return text ? state.marks.add(doc, [markOf(doc, text, currentFoundClass)]) : state.marks;
}

function firstFrom(found: readonly FoundText[], from: number): number {
  if (found.length === 0) return -1;
  return Math.max(
    found.findIndex((text) => text.from >= from),
    0,
  );
}

function placeAfter(tr: Transaction, place: number): number | null {
  const mapped = tr.mapping.mapResult(place);
  if (!mapped.deleted) return mapped.pos;
  const start = tr.before.content.findDiffStart(tr.doc.content);
  if (start === null || place < start) return place;
  const end = tr.before.content.findDiffEnd(tr.doc.content);
  return end && place >= end.a ? place + end.b - end.a : null;
}

function sameText(tr: Transaction, found: readonly FoundText[], before: FoundText | undefined, from: number): number {
  if (!before) return firstFrom(found, from);
  const place = placeAfter(tr, before.from);
  const moved = found.findIndex((text) => text.from === place);
  if (moved >= 0) return moved;
  const same = found.findIndex((text) => text.blockId === before.blockId && text.ordinal === before.ordinal);
  return same >= 0 ? same : firstFrom(found, before.from);
}

function searched(
  doc: ProseMirrorNode,
  state: FindState,
  currentIn: (found: readonly FoundText[]) => number,
): FindState {
  const { found, outOfSight } = findInDocument(doc, state.query, state.dateText, state.hidden);
  const next = {
    ...state,
    found,
    outOfSight,
    current: currentIn(found),
    marks: DecorationSet.create(
      doc,
      found.map((text) => markOf(doc, text, foundClass)),
    ),
  };
  return { ...next, painted: painted(doc, next) };
}

function nextFindState(tr: Transaction, state: FindState): FindState {
  const action = tr.getMeta(findKey) as FindAction | undefined;
  const keepCurrent = (found: readonly FoundText[]) => sameText(tr, found, state.found[state.current], state.from);
  if (!action) return tr.docChanged && state.query.text ? searched(tr.doc, state, keepCurrent) : state;
  switch (action.type) {
    case "search":
      return searched(
        tr.doc,
        { ...state, query: action.query, dateText: action.dateText, from: action.from },
        (found) => firstFrom(found, action.from),
      );
    case "continue":
      return searched(tr.doc, { ...state, from: action.from }, (found) => firstFrom(found, action.from));
    case "hide":
      return state.query.text
        ? searched(tr.doc, { ...state, hidden: action.hidden }, keepCurrent)
        : { ...state, hidden: action.hidden };
    case "step": {
      const next = { ...state, current: action.current };
      return { ...next, painted: painted(tr.doc, next) };
    }
    case "stop":
      return { ...nothing, hidden: state.hidden };
  }
}

export const findPlugin = new Plugin<FindState>({
  key: findKey,
  state: { init: () => nothing, apply: nextFindState },
  props: { decorations: (state) => findStateOf(state).painted },
});

export const findExtension = createExtension({ key: "documentFind", prosemirrorPlugins: [findPlugin] });

export function searchFor(state: EditorState, query: FindQuery, from: number, dateText: DateText): Transaction {
  return state.tr.setMeta(findKey, { type: "search", query, from, dateText } satisfies FindAction);
}

export function stepFound(state: EditorState, by: 1 | -1): Transaction | null {
  const { found, current } = findStateOf(state);
  if (found.length === 0) return null;
  const next = (current + by + found.length) % found.length;
  return state.tr.setMeta(findKey, { type: "step", current: next } satisfies FindAction);
}

export function hideRows(state: EditorState, hidden: HiddenRows): Transaction {
  return state.tr.setMeta(findKey, { type: "hide", hidden } satisfies FindAction);
}

export function stopFinding(state: EditorState, select: boolean): Transaction {
  const { found, current } = findStateOf(state);
  const text = found[current];
  const tr = state.tr.setMeta(findKey, { type: "stop" } satisfies FindAction);
  return select && text ? tr.setSelection(TextSelection.create(tr.doc, text.from, text.to)) : tr;
}

function replaceText(tr: Transaction, text: FoundText, replacement: string): void {
  const marks = tr.doc.nodeAt(text.from)?.marks ?? [];
  if (replacement) tr.replaceWith(text.from, text.to, tr.doc.type.schema.text(replacement, marks));
  else tr.delete(text.from, text.to);
}

export function replaceCurrent(state: EditorState, replacement: string): Transaction | null {
  const { found, current } = findStateOf(state);
  const text = found[current];
  if (!text || text.kept) return null;
  const tr = state.tr;
  replaceText(tr, text, replacement);
  return tr.setMeta(findKey, { type: "continue", from: text.from + replacement.length } satisfies FindAction);
}

export type Replaced = { tr: Transaction; replaced: number; kept: number };

export function replaceEvery(state: EditorState, replacement: string): Replaced | null {
  const { found } = findStateOf(state);
  const open = found.filter((text) => !text.kept);
  if (open.length === 0) return null;
  const tr = state.tr;
  for (const text of [...open].reverse()) replaceText(tr, text, replacement);
  return { tr, replaced: open.length, kept: found.length - open.length };
}
