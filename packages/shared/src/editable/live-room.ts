import * as Y from "yjs";
import { Workbook } from "../spreadsheet/workbook.ts";
import type { EditableArtifactKind } from "../work.ts";
import {
  extendLiveLines,
  idsOfCellKey,
  liveWorkbookOf,
  newLiveLineId,
  formulaRangeShrinker,
  liveCellsOf,
  storedCellsOf,
  workbookOfLive,
  type LiveCellChange,
  type LiveLineAxis,
} from "./live-spreadsheet.ts";

export { idsOfCellKey, liveWorkbookOf, workbookOfLive, type LiveCellChange, type LiveLineAxis };

export type LiveNode =
  | { readonly type: "value" }
  | { readonly type: "text" }
  | { readonly type: "order" }
  | { readonly type: "map"; readonly fields: Readonly<Record<string, LiveNode>>; readonly rest: LiveNode }
  | { readonly type: "list"; readonly key: string; readonly item: LiveNode };

export const liveValue: LiveNode = { type: "value" };
export const liveText: LiveNode = { type: "text" };
export const liveOrder: LiveNode = { type: "order" };

export function liveMap(fields: Readonly<Record<string, LiveNode>> = {}, rest: LiveNode = liveValue): LiveNode {
  return { type: "map", fields, rest };
}

export function liveList(item: LiveNode, key = "id"): LiveNode {
  return { type: "list", key, item };
}

export const liveRoomShapes = {
  board: liveMap({ elements: liveList(liveMap()), appState: liveMap(), files: liveMap() }),
  presentation: liveMap({
    slides: liveList(
      liveMap({
        kicker: liveText,
        title: liveText,
        subtitle: liveText,
        body: liveText,
        notes: liveText,
        placements: liveMap({}, liveMap({ frame: liveMap() })),
        elements: liveList(liveMap({ text: liveText, frame: liveMap() })),
      }),
    ),
  }),
  deck: liveMap({ css: liveText, slides: liveList(liveMap({ html: liveText, notes: liveText })) }),
  design: liveMap({
    css: liveText,
    sections: liveList(liveMap()),
    components: liveList(liveMap({ html: liveText })),
    frames: liveList(liveMap({ html: liveText })),
  }),
  video: liveMap({ css: liveText, scenes: liveList(liveMap({ html: liveText })) }),
  spreadsheet: liveMap({
    sheets: liveList(
      liveMap({
        rows: liveOrder,
        columns: liveOrder,
        cells: liveMap({}, liveMap()),
        rowSettings: liveMap(),
        columnSettings: liveMap(),
      }),
    ),
  }),
} as const satisfies Partial<Record<EditableArtifactKind, LiveNode>>;

export type LiveRoomKind = keyof typeof liveRoomShapes;

export const liveRoomContentName = "live-content";
export const liveRoomMetaName = "live-meta";

const listOrderKey = "order";
const listItemsKey = "items";

export function isLiveRoomKind(kind: string): kind is LiveRoomKind {
  return Object.hasOwn(liveRoomShapes, kind);
}

export function liveRoomKindOf(doc: Y.Doc): LiveRoomKind | null {
  const kind: unknown = doc.getMap(liveRoomMetaName).get("kind");
  return typeof kind === "string" && isLiveRoomKind(kind) ? kind : null;
}

type LiveRoomAdapter = {
  toRoom: (content: Record<string, unknown>, current: Record<string, unknown>) => Record<string, unknown> | null;
  fromRoom: (stored: Record<string, unknown>) => Record<string, unknown>;
};

const liveRoomAdapters: Partial<Record<LiveRoomKind, LiveRoomAdapter>> = {
  spreadsheet: {
    toRoom: (content, current) => {
      const workbook = Workbook.safeParse(content);
      return workbook.success ? liveWorkbookOf(workbook.data, current) : null;
    },
    fromRoom: workbookOfLive,
  },
};

export function readLiveRoom(doc: Y.Doc): { kind: LiveRoomKind; content: Record<string, unknown> } | null {
  const kind = liveRoomKindOf(doc);
  if (!kind) return null;
  const stored = readMap(doc.getMap(liveRoomContentName), liveRoomShapes[kind]);
  return { kind, content: liveRoomAdapters[kind]?.fromRoom(stored) ?? stored };
}

export function writeLiveRoom(doc: Y.Doc, kind: LiveRoomKind, content: object, origin: unknown = null): void {
  const next: unknown = JSON.parse(JSON.stringify(content));
  if (!isRecord(next)) return;
  doc.transact(() => {
    const root = doc.getMap(liveRoomContentName);
    const adapter = liveRoomAdapters[kind];
    const stored = adapter ? adapter.toRoom(next, readMap(root, liveRoomShapes[kind])) : next;
    if (!stored) return;
    const meta = doc.getMap(liveRoomMetaName);
    if (meta.get("kind") !== kind) meta.set("kind", kind);
    reconcileMap(root, liveRoomShapes[kind], stored);
  }, origin);
}

function liveSheetOf(doc: Y.Doc, sheetId: string): Y.Map<unknown> | null {
  if (liveRoomKindOf(doc) !== "spreadsheet") return null;
  const sheets = doc.getMap(liveRoomContentName).get("sheets");
  const items = sheets instanceof Y.Map ? (sheets as Y.Map<unknown>).get(listItemsKey) : undefined;
  const sheet = items instanceof Y.Map ? (items as Y.Map<unknown>).get(sheetId) : undefined;
  return sheet instanceof Y.Map ? (sheet as Y.Map<unknown>) : null;
}

function storedIndexOf(stored: readonly string[], at: number): number {
  const seen = new Set<string>();
  for (const [index, id] of stored.entries()) {
    if (seen.has(id)) continue;
    if (seen.size === at) return index;
    seen.add(id);
  }
  return stored.length;
}

export function insertLiveLines(
  doc: Y.Doc,
  sheetId: string,
  axis: LiveLineAxis,
  at: number,
  count: number,
  origin: unknown = null,
): void {
  doc.transact(() => {
    const sheet = liveSheetOf(doc, sheetId);
    if (!sheet || count < 1 || at < 0) return;
    const lines = arrayAt(sheet, axis);
    const shown = readOrder(lines as Y.Array<unknown>);
    if (at > shown.length) lines.insert(lines.length, extendLiveLines(shown, at, axis));
    const added = Array.from({ length: count }, () => newLiveLineId(axis));
    lines.insert(storedIndexOf(lines.toArray(), at), added);
  }, origin);
}

export function removeLiveLines(
  doc: Y.Doc,
  sheetId: string,
  axis: LiveLineAxis,
  at: number,
  count: number,
  origin: unknown = null,
): void {
  doc.transact(() => {
    const sheet = liveSheetOf(doc, sheetId);
    if (!sheet || count < 1 || at < 0) return;
    const shown = readOrder(arrayAt(sheet, axis) as Y.Array<unknown>);
    removeLineIds(doc, sheet, sheetId, axis, new Set(shown.slice(at, at + count)));
  }, origin);
}

function removeLineIds(
  doc: Y.Doc,
  sheet: Y.Map<unknown>,
  sheetId: string,
  axis: LiveLineAxis,
  removed: ReadonlySet<string>,
): void {
  if (removed.size === 0) return;
  const lines = arrayAt(sheet, axis);
  const shrink = formulaRangeShrinker({ sheetId, axis, removed, order: readOrder(lines as Y.Array<unknown>) });
  const sheets = doc.getMap(liveRoomContentName).get("sheets") as Y.Map<unknown>;
  const items = sheets.get(listItemsKey) as Y.Map<unknown>;
  for (const other of items.values()) {
    const cells = other instanceof Y.Map ? (other as Y.Map<unknown>).get("cells") : undefined;
    if (!(cells instanceof Y.Map)) continue;
    for (const cell of (cells as Y.Map<unknown>).values()) {
      if (!(cell instanceof Y.Map)) continue;
      const formula: unknown = (cell as Y.Map<unknown>).get("formula");
      if (typeof formula !== "string") continue;
      const shrunk = shrink(formula);
      if (shrunk !== formula) (cell as Y.Map<unknown>).set("formula", shrunk);
    }
  }
  const stored = lines.toArray();
  for (let index = stored.length - 1; index >= 0; index -= 1) {
    if (removed.has(stored[index] ?? "")) lines.delete(index, 1);
  }
  const cells = mapAt(sheet, "cells");
  for (const key of [...cells.keys()]) {
    const ids = idsOfCellKey(key);
    if (ids && removed.has(axis === "rows" ? ids.rowId : ids.columnId)) cells.delete(key);
  }
  const settings = sheet.get(settingsKeyOf(axis));
  if (settings instanceof Y.Map) {
    for (const id of removed) (settings as Y.Map<unknown>).delete(id);
  }
}

function settingsKeyOf(axis: LiveLineAxis): "rowSettings" | "columnSettings" {
  return axis === "rows" ? "rowSettings" : "columnSettings";
}

export type LiveRoomSnapshot = {
  kind: LiveRoomKind;
  stored: Record<string, unknown>;
  content: Record<string, unknown>;
};

function snapshotOf(kind: LiveRoomKind, stored: Record<string, unknown>): LiveRoomSnapshot {
  const adapter = liveRoomAdapters[kind];
  return { kind, stored, content: adapter ? adapter.fromRoom(stored) : structuredClone(stored) };
}

export function liveRoomSnapshot(doc: Y.Doc): LiveRoomSnapshot | null {
  const kind = liveRoomKindOf(doc);
  if (!kind) return null;
  return snapshotOf(kind, readMap(doc.getMap(liveRoomContentName), liveRoomShapes[kind]));
}

export function writeLiveRoomChange(
  doc: Y.Doc,
  base: LiveRoomSnapshot,
  next: object,
  origin: unknown = null,
): LiveRoomSnapshot | null {
  const after: unknown = JSON.parse(JSON.stringify(next));
  if (!isRecord(after)) return null;
  const adapter = liveRoomAdapters[base.kind];
  const stored = adapter ? adapter.toRoom(after, base.stored) : after;
  if (!stored || liveRoomKindOf(doc) !== base.kind) return null;
  doc.transact(() => {
    applyMapChange(doc.getMap(liveRoomContentName), liveRoomShapes[base.kind], base.stored, stored);
  }, origin);
  return snapshotOf(base.kind, stored);
}

const liveCell = liveMap();

type ShownCells = { stored: Record<string, unknown>; content: Record<string, unknown> };

function shownSheetCells(shown: LiveRoomSnapshot, sheetId: string): ShownCells | null {
  if (shown.kind !== "spreadsheet") return null;
  const stored = storedSheets(shown.stored).find((sheet) => sheet.id === sheetId)?.cells;
  const content = storedSheets(shown.content).find((sheet) => sheet.id === sheetId)?.cells;
  return isRecord(stored) && isRecord(content) ? { stored, content } : null;
}

function putOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value === null || value === undefined) delete target[key];
  else setOwn(target, key, value);
}

export function writeLiveCells(
  doc: Y.Doc,
  shown: LiveRoomSnapshot,
  sheetId: string,
  changes: readonly LiveCellChange[],
  origin: unknown = null,
): boolean {
  if (liveRoomKindOf(doc) !== "spreadsheet") return false;
  const cells = liveSheetOf(doc, sheetId)?.get("cells");
  const shownCells = shownSheetCells(shown, sheetId);
  const stored = shownCells ? storedCellsOf(shown.stored, sheetId, changes) : null;
  if (!(cells instanceof Y.Map) || !shownCells || !stored) return false;
  const target = cells as Y.Map<unknown>;
  doc.transact(() => {
    for (const { key, cell } of stored) {
      if (cell === null) target.delete(key);
      else reconcileEntry(target, key, liveCell, cell);
    }
  }, origin);
  const shownByAddress = new Map(changes.map((change) => [change.address, change.cell]));
  for (const { key, address, cell } of stored) {
    putOwn(shownCells.stored, key, cell);
    putOwn(shownCells.content, address, shownByAddress.get(address));
  }
  return true;
}

export type LiveCellEdits = Map<string, Set<string>>;

export function liveCellEdits(events: readonly Y.YEvent<Y.AbstractType<unknown>>[]): LiveCellEdits | null {
  const edits: LiveCellEdits = new Map();
  for (const event of events) {
    const [sheets, items, sheetId, cells, key, ...rest] = event.path;
    if (sheets !== "sheets" || items !== listItemsKey || typeof sheetId !== "string" || cells !== "cells") return null;
    if (rest.length > 0) return null;
    const keys = edits.get(sheetId) ?? new Set<string>();
    edits.set(sheetId, keys);
    if (key === undefined) {
      if (!(event instanceof Y.YMapEvent)) return null;
      for (const changed of event.keysChanged) if (typeof changed === "string") keys.add(changed);
    } else if (typeof key === "string") keys.add(key);
    else return null;
  }
  return edits;
}

export function readLiveCells(
  doc: Y.Doc,
  shown: LiveRoomSnapshot,
  edits: LiveCellEdits,
): { sheetId: string; changes: LiveCellChange[] }[] | null {
  const read: { sheetId: string; keys: Set<string>; shownCells: ShownCells }[] = [];
  for (const [sheetId, keys] of edits) {
    const shownCells = shownSheetCells(shown, sheetId);
    const cells = liveSheetOf(doc, sheetId)?.get("cells");
    if (!shownCells || !(cells instanceof Y.Map)) return null;
    for (const key of keys) {
      const stored: unknown = (cells as Y.Map<unknown>).get(key);
      putOwn(shownCells.stored, key, stored instanceof Y.Map ? readMap(stored as Y.Map<unknown>, liveCell) : undefined);
    }
    read.push({ sheetId, keys, shownCells });
  }
  return read.map(({ sheetId, keys, shownCells }) => {
    const changes = liveCellsOf(shown.stored, sheetId, keys);
    for (const { address, cell } of changes) putOwn(shownCells.content, address, cell);
    return { sheetId, changes };
  });
}

export function liveSheetLines(shown: LiveRoomSnapshot): Map<string, Record<LiveLineAxis, string[]>> {
  const lines = new Map<string, Record<LiveLineAxis, string[]>>();
  if (shown.kind !== "spreadsheet") return lines;
  for (const sheet of storedSheets(shown.stored)) {
    if (typeof sheet.id === "string") lines.set(sheet.id, { rows: idsIn(sheet.rows), columns: idsIn(sheet.columns) });
  }
  return lines;
}

export function insertShownLines(
  doc: Y.Doc,
  shown: LiveRoomSnapshot,
  sheetId: string,
  axis: LiveLineAxis,
  at: number,
  count: number,
  origin: unknown = null,
): LiveRoomSnapshot {
  const sheet = shown.kind === "spreadsheet" ? storedSheets(shown.stored).find((item) => item.id === sheetId) : null;
  if (!sheet || count < 1 || at < 0) return shown;
  const order = idsIn(sheet[axis]);
  const extension = at > order.length ? extendLiveLines(order, at, axis) : [];
  const added = Array.from({ length: count }, () => newLiveLineId(axis));
  order.splice(at, 0, ...added);
  doc.transact(() => {
    const target = liveSheetOf(doc, sheetId);
    if (!target) return;
    const lines = arrayAt(target, axis);
    const stored = new Set(lines.toArray());
    const missing = extension.filter((id) => !stored.has(id));
    if (missing.length > 0) lines.insert(lines.length, missing);
    const present = new Set(lines.toArray());
    let anchor: string | null = null;
    for (let index = at - 1; index >= 0 && anchor === null; index -= 1) {
      const candidate = order[index];
      if (candidate !== undefined && present.has(candidate)) anchor = candidate;
    }
    lines.insert(anchor === null ? 0 : lines.toArray().indexOf(anchor) + 1, added);
  }, origin);
  return snapshotOf(
    shown.kind,
    withSheets(shown.stored, (item) => (item.id === sheetId ? { ...item, [axis]: order } : item)),
  );
}

export function removeShownLines(
  doc: Y.Doc,
  shown: LiveRoomSnapshot,
  sheetId: string,
  axis: LiveLineAxis,
  at: number,
  count: number,
  origin: unknown = null,
): LiveRoomSnapshot {
  const sheet = shown.kind === "spreadsheet" ? storedSheets(shown.stored).find((item) => item.id === sheetId) : null;
  if (!sheet || count < 1 || at < 0) return shown;
  const order = idsIn(sheet[axis]);
  const removed = new Set(order.slice(at, at + count));
  if (removed.size === 0) return shown;
  doc.transact(() => {
    const target = liveSheetOf(doc, sheetId);
    if (target) removeLineIds(doc, target, sheetId, axis, removed);
  }, origin);
  const shrink = formulaRangeShrinker({ sheetId, axis, removed, order });
  const settingsKey = settingsKeyOf(axis);
  return snapshotOf(
    shown.kind,
    withSheets(shown.stored, (item) => {
      const cells = Object.fromEntries(
        Object.entries(isRecord(item.cells) ? item.cells : {}).flatMap(([key, cell]) => {
          const ids = item.id === sheetId ? idsOfCellKey(key) : null;
          if (ids && removed.has(axis === "rows" ? ids.rowId : ids.columnId)) return [];
          return [
            [
              key,
              isRecord(cell) && typeof cell.formula === "string" ? { ...cell, formula: shrink(cell.formula) } : cell,
            ],
          ];
        }),
      );
      if (item.id !== sheetId) return { ...item, cells };
      const settings = item[settingsKey];
      return {
        ...item,
        [axis]: order.filter((id) => !removed.has(id)),
        cells,
        ...(isRecord(settings)
          ? { [settingsKey]: Object.fromEntries(Object.entries(settings).filter(([id]) => !removed.has(id))) }
          : {}),
      };
    }),
  );
}

function storedSheets(stored: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(stored.sheets) ? stored.sheets.filter(isRecord) : [];
}

function withSheets(
  stored: Record<string, unknown>,
  change: (sheet: Record<string, unknown>) => Record<string, unknown>,
): Record<string, unknown> {
  return { ...stored, sheets: storedSheets(stored).map(change) };
}

function idsIn(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
}

function ownValue(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function applyMapChange(
  target: Y.Map<unknown>,
  node: LiveNode,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): void {
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const was = ownValue(before, key);
    const now = ownValue(after, key);
    if (sameJson(was, now)) continue;
    if (!Object.hasOwn(after, key)) {
      target.delete(key);
      continue;
    }
    applyEntryChange(target, key, childNode(node, key), was, now);
  }
}

function applyEntryChange(target: Y.Map<unknown>, key: string, node: LiveNode, was: unknown, now: unknown): void {
  const current = target.get(key);
  if (node.type === "text" && typeof now === "string" && current instanceof Y.Text) {
    if (typeof was === "string") applyTextEdit(current, was, now);
    else applyTextChange(current, now);
    return;
  }
  if (node.type === "map" && isRecord(now) && current instanceof Y.Map) {
    applyMapChange(current as Y.Map<unknown>, node, isRecord(was) ? was : {}, now);
    return;
  }
  if (node.type === "list" && current instanceof Y.Map) {
    if (keyedIds(now, node.key)) {
      const before = keyedIds(was, node.key) ? (was as Record<string, unknown>[]) : [];
      applyListChange(current as Y.Map<unknown>, node, before, now as Record<string, unknown>[]);
      return;
    }
  }
  if (node.type === "order" && current instanceof Y.Array) {
    const afterIds = uniqueIds(now);
    if (afterIds) {
      applyOrderChange(current as Y.Array<string>, uniqueIds(was) ?? [], afterIds);
      return;
    }
  }
  reconcileEntry(target, key, node, now);
}

function applyListChange(
  container: Y.Map<unknown>,
  node: Extract<LiveNode, { type: "list" }>,
  before: Record<string, unknown>[],
  after: Record<string, unknown>[],
): void {
  const idOf = (item: Record<string, unknown>) => String(item[node.key]);
  const beforeItems = new Map(before.map((item) => [idOf(item), item]));
  const afterIds = after.map(idOf);
  applyOrderChange(arrayAt(container, listOrderKey), [...beforeItems.keys()], afterIds);
  const items = mapAt(container, listItemsKey);
  const kept = new Set(afterIds);
  for (const id of beforeItems.keys()) {
    if (!kept.has(id)) items.delete(id);
  }
  for (const item of after) {
    const id = idOf(item);
    const was = beforeItems.get(id);
    if (was !== undefined && sameJson(was, item)) continue;
    if (items.has(id)) applyEntryChange(items, id, node.item, was, item);
    else if (was === undefined) reconcileEntry(items, id, node.item, item);
  }
}

function applyOrderChange(target: Y.Array<string>, before: readonly string[], after: readonly string[]): void {
  const afterAt = new Map(after.map((id, at) => [id, at]));
  const common = before.filter((id) => afterAt.has(id));
  const stable = new Set(longestIncreasing(common.map((id) => afterAt.get(id) ?? 0)).map((at) => common[at] ?? ""));
  const leaving = new Set(before.filter((id) => !stable.has(id)));
  const stored = target.toArray();
  const wasStored = new Set(stored);
  for (let index = stored.length - 1; index >= 0; index -= 1) {
    if (leaving.has(stored[index] ?? "")) target.delete(index, 1);
  }
  const beforeIds = new Set(before);
  const arriving = new Set(after.filter((id) => !stable.has(id) && (!beforeIds.has(id) || wasStored.has(id))));
  if (arriving.size === 0) return;
  const remaining = new Map<string, number>();
  target.toArray().forEach((id, at) => {
    if (!remaining.has(id)) remaining.set(id, at);
  });
  const groups = new Map<number, string[]>();
  const placed = new Set<string>();
  let gap = -1;
  for (const id of after) {
    const at = remaining.get(id);
    if (at !== undefined) {
      gap = at;
      continue;
    }
    if (!arriving.has(id) || placed.has(id)) continue;
    placed.add(id);
    const group = groups.get(gap);
    if (group) group.push(id);
    else groups.set(gap, [id]);
  }
  for (const [at, ids] of [...groups].sort((left, right) => right[0] - left[0])) target.insert(at + 1, ids);
}

export function liveRoomState(kind: LiveRoomKind, content: object): Uint8Array {
  const doc = new Y.Doc();
  try {
    writeLiveRoom(doc, kind, content);
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function childNode(node: LiveNode, key: string): LiveNode {
  if (node.type !== "map") return liveValue;
  return Object.hasOwn(node.fields, key) ? (node.fields[key] ?? node.rest) : node.rest;
}

function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left)) {
    return Array.isArray(right) && left.length === right.length && left.every((item, at) => sameJson(item, right[at]));
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && sameJson(left[key], right[key]))
  );
}

function keyedIds(value: unknown, key: string): string[] | null {
  if (!Array.isArray(value)) return null;
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const id: unknown = isRecord(item) ? item[key] : undefined;
    if (typeof id !== "string" || seen.has(id)) return null;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function uniqueIds(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  for (const id of value) {
    if (typeof id !== "string" || seen.has(id)) return null;
    seen.add(id);
  }
  return value as string[];
}

function mapAt(parent: Y.Map<unknown>, key: string): Y.Map<unknown> {
  const current = parent.get(key);
  return current instanceof Y.Map ? (current as Y.Map<unknown>) : parent.set(key, new Y.Map<unknown>());
}

function arrayAt(parent: Y.Map<unknown>, key: string): Y.Array<string> {
  const current = parent.get(key);
  return current instanceof Y.Array ? (current as Y.Array<string>) : parent.set(key, new Y.Array<string>());
}

function reconcileMap(target: Y.Map<unknown>, node: LiveNode, next: Record<string, unknown>): void {
  for (const key of [...target.keys()]) {
    if (!Object.hasOwn(next, key)) target.delete(key);
  }
  for (const [key, value] of Object.entries(next)) reconcileEntry(target, key, childNode(node, key), value);
}

function reconcileEntry(target: Y.Map<unknown>, key: string, node: LiveNode, next: unknown): void {
  const current = target.get(key);
  if (node.type === "text" && typeof next === "string") {
    if (current instanceof Y.Text) applyTextChange(current, next);
    else target.set(key, new Y.Text(next));
    return;
  }
  if (node.type === "map" && isRecord(next)) {
    reconcileMap(mapAt(target, key), node, next);
    return;
  }
  if (node.type === "list") {
    const ids = keyedIds(next, node.key);
    if (ids) {
      reconcileList(mapAt(target, key), node.item, next as Record<string, unknown>[], ids);
      return;
    }
  }
  if (node.type === "order") {
    const ids = uniqueIds(next);
    if (ids) {
      reconcileOrder(arrayAt(target, key), ids);
      return;
    }
  }
  if (current instanceof Y.AbstractType || current === undefined || !sameJson(current, next)) target.set(key, next);
}

function reconcileList(container: Y.Map<unknown>, item: LiveNode, next: Record<string, unknown>[], ids: string[]) {
  for (const key of [...container.keys()]) {
    if (key !== listOrderKey && key !== listItemsKey) container.delete(key);
  }
  reconcileOrder(arrayAt(container, listOrderKey), ids);
  const items = mapAt(container, listItemsKey);
  const wanted = new Set(ids);
  for (const id of [...items.keys()]) {
    if (!wanted.has(id)) items.delete(id);
  }
  next.forEach((value, at) => reconcileEntry(items, ids[at] ?? "", item, value));
}

function longestIncreasing(values: readonly number[]): number[] {
  const tails: number[] = [];
  const previous = new Array<number>(values.length).fill(-1);
  values.forEach((value, at) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((values[tails[middle] ?? 0] ?? 0) < value) low = middle + 1;
      else high = middle;
    }
    if (low > 0) previous[at] = tails[low - 1] ?? -1;
    tails[low] = at;
  });
  const picked: number[] = [];
  for (let at = tails.at(-1) ?? -1; at !== -1; at = previous[at] ?? -1) picked.push(at);
  return picked.reverse();
}

function reconcileOrder(target: Y.Array<string>, ids: readonly string[]): void {
  const wanted = new Map(ids.map((id, at) => [id, at]));
  const current = target.toArray();
  const seen = new Set<string>();
  const candidates: number[] = [];
  current.forEach((id, at) => {
    if (seen.has(id) || !wanted.has(id)) return;
    seen.add(id);
    candidates.push(at);
  });
  const staying = new Set(
    longestIncreasing(candidates.map((at) => wanted.get(current[at] ?? "") ?? 0)).map((at) => candidates[at] ?? -1),
  );
  let end = current.length;
  while (end > 0) {
    if (staying.has(end - 1)) {
      end -= 1;
      continue;
    }
    let start = end - 1;
    while (start > 0 && !staying.has(start - 1)) start -= 1;
    target.delete(start, end - start);
    end = start;
  }
  const remaining = current.filter((_id, at) => staying.has(at));
  let position = 0;
  let pointer = 0;
  let pending: string[] = [];
  const flush = () => {
    if (pending.length === 0) return;
    target.insert(position, pending);
    position += pending.length;
    pending = [];
  };
  for (const id of ids) {
    if (remaining[pointer] === id) {
      flush();
      pointer += 1;
      position += 1;
    } else {
      pending.push(id);
    }
  }
  flush();
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

type TextHunk = { start: number; removed: number; inserted: string };

function textHunk(before: string, after: string): TextHunk {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before.charCodeAt(start) === after.charCodeAt(start)) start += 1;
  let end = 0;
  while (
    end < shortest - start &&
    before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)
  ) {
    end += 1;
  }
  if (start > 0 && isHighSurrogate(before.charCodeAt(start - 1))) start -= 1;
  if (end > 0 && isLowSurrogate(before.charCodeAt(before.length - end))) end -= 1;
  return { start, removed: before.length - start - end, inserted: after.slice(start, after.length - end) };
}

function applyHunk(target: Y.Text, at: number, removed: number, inserted: string): void {
  if (removed > 0) target.delete(at, removed);
  if (inserted.length > 0) target.insert(at, inserted);
}

function applyTextChange(target: Y.Text, next: string): void {
  const current = target.toString();
  if (current === next) return;
  const hunk = textHunk(current, next);
  applyHunk(target, hunk.start, hunk.removed, hunk.inserted);
}

function applyTextEdit(target: Y.Text, before: string, after: string): void {
  if (before === after) return;
  const hunk = textHunk(before, after);
  if (target.toString() === before) {
    applyHunk(target, hunk.start, hunk.removed, hunk.inserted);
    return;
  }
  const parts = wordHunks(before, hunk);
  const skipPresent = parts.length > 1;
  for (const part of parts.reverse()) {
    if (!applyInPlace(target, before, part, skipPresent)) applyAnchored(target, before, part);
  }
}

function applyInPlace(target: Y.Text, before: string, hunk: TextHunk, skipPresent: boolean): boolean {
  const current = target.toString();
  const left = before.slice(0, hunk.start);
  const replaced = before.slice(hunk.start, hunk.start + hunk.removed);
  const right = before.slice(hunk.start + hunk.removed);
  const present = (at: number) =>
    skipPresent &&
    replaced.length === 0 &&
    hunk.inserted.length > 0 &&
    (current.startsWith(hunk.inserted, at) || current.slice(0, at).endsWith(hunk.inserted));
  if (current.startsWith(left) && current.slice(left.length, left.length + replaced.length) === replaced) {
    if (present(left.length)) return true;
    const shared = replaced.length === 0 ? sharedStart(current, left.length, hunk.inserted) : 0;
    applyHunk(target, left.length + shared, replaced.length, hunk.inserted.slice(shared));
    return true;
  }
  const fromEnd = current.length - right.length - replaced.length;
  if (fromEnd >= 0 && current.endsWith(right) && current.slice(fromEnd, fromEnd + replaced.length) === replaced) {
    if (!present(fromEnd)) applyHunk(target, fromEnd, replaced.length, hunk.inserted);
    return true;
  }
  return false;
}

function applyAnchored(target: Y.Text, before: string, hunk: TextHunk): void {
  const current = target.toString();
  const left = before.slice(0, hunk.start);
  const replaced = before.slice(hunk.start, hunk.start + hunk.removed);
  const right = before.slice(hunk.start + hunk.removed);
  const leftAnchor = left.slice(-textAnchorLength);
  const leftFound = onlyIndexOf(current, leftAnchor);
  if (leftFound >= 0) {
    const at = leftFound + leftAnchor.length;
    if (replaced.length > 0 && current.startsWith(replaced, at)) {
      applyHunk(target, at, replaced.length, hunk.inserted);
      return;
    }
    const shared = sharedStart(current, at, hunk.inserted);
    applyHunk(target, at + shared, 0, hunk.inserted.slice(shared));
    return;
  }
  const rightAnchor = right.slice(0, textAnchorLength);
  const rightFound = onlyIndexOf(current, rightAnchor);
  if (rightFound >= 0) {
    const start = rightFound - replaced.length;
    const removable = start >= 0 && current.startsWith(replaced, start);
    const alreadyIn = hunk.inserted.length > 0 && current.slice(0, rightFound).endsWith(hunk.inserted);
    if (!removable && alreadyIn) return;
    applyHunk(target, removable ? start : rightFound, removable ? replaced.length : 0, hunk.inserted);
    return;
  }
  let at = Math.min(hunk.start, current.length);
  if (at > 0 && isHighSurrogate(current.charCodeAt(at - 1)) && isLowSurrogate(current.charCodeAt(at))) at -= 1;
  applyHunk(target, at, 0, hunk.inserted);
}

function sharedStart(text: string, at: number, inserted: string): number {
  const limit = Math.min(text.length - at, inserted.length);
  let shared = 0;
  while (shared < limit && text.charCodeAt(at + shared) === inserted.charCodeAt(shared)) shared += 1;
  if (shared > 0 && shared < inserted.length && isHighSurrogate(inserted.charCodeAt(shared - 1))) shared -= 1;
  return shared;
}

const wordPattern = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;
const wordDiffCellLimit = 1_000_000;

function wordsOf(text: string): string[] | null {
  const words = text.match(wordPattern) ?? [];
  return words.join("") === text ? words : null;
}

function wordHunks(before: string, hunk: TextHunk): TextHunk[] {
  const removed = wordsOf(before.slice(hunk.start, hunk.start + hunk.removed));
  const inserted = wordsOf(hunk.inserted);
  if (!removed || !inserted || removed.length === 0 || inserted.length === 0) return [hunk];
  const rows = removed.length + 1;
  const columns = inserted.length + 1;
  if (rows * columns > wordDiffCellLimit) return [hunk];
  const common = new Uint32Array(rows * columns);
  for (let row = removed.length - 1; row >= 0; row -= 1) {
    for (let column = inserted.length - 1; column >= 0; column -= 1) {
      common[row * columns + column] =
        removed[row] === inserted[column]
          ? (common[(row + 1) * columns + column + 1] ?? 0) + 1
          : Math.max(common[(row + 1) * columns + column] ?? 0, common[row * columns + column + 1] ?? 0);
    }
  }
  const parts: TextHunk[] = [];
  let pending: TextHunk | null = null;
  let offset = hunk.start;
  let row = 0;
  let column = 0;
  while (row < removed.length || column < inserted.length) {
    const same = row < removed.length && column < inserted.length && removed[row] === inserted[column];
    if (same) {
      if (pending) parts.push(pending);
      pending = null;
      offset += removed[row]?.length ?? 0;
      row += 1;
      column += 1;
    } else if (
      column < inserted.length &&
      (row === removed.length ||
        (common[row * columns + column + 1] ?? 0) >= (common[(row + 1) * columns + column] ?? 0))
    ) {
      pending ??= { start: offset, removed: 0, inserted: "" };
      pending.inserted += inserted[column] ?? "";
      column += 1;
    } else {
      const word = removed[row] ?? "";
      pending ??= { start: offset, removed: 0, inserted: "" };
      pending.removed += word.length;
      offset += word.length;
      row += 1;
    }
  }
  if (pending) parts.push(pending);
  return parts.length > 1 ? parts : [hunk];
}

const textAnchorLength = 24;

function onlyIndexOf(text: string, anchor: string): number {
  if (anchor.length === 0) return -1;
  const found = text.indexOf(anchor);
  return found >= 0 && text.indexOf(anchor, found + 1) < 0 ? found : -1;
}

function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

function readEntry(stored: unknown, node: LiveNode): unknown {
  if (stored instanceof Y.Text) return stored.toString();
  if (stored instanceof Y.Array) return readOrder(stored as Y.Array<unknown>);
  if (stored instanceof Y.Map) {
    const map = stored as Y.Map<unknown>;
    return node.type === "list" ? readList(map, node.item) : readMap(map, node);
  }
  return stored;
}

function readOrder(stored: Y.Array<unknown>): string[] {
  const seen = new Set<string>();
  for (const id of stored.toArray()) {
    if (typeof id === "string") seen.add(id);
  }
  return [...seen];
}

function readMap(map: Y.Map<unknown>, node: LiveNode): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, stored] of map.entries()) setOwn(result, key, readEntry(stored, childNode(node, key)));
  return result;
}

function readList(container: Y.Map<unknown>, item: LiveNode): unknown[] {
  const order = container.get(listOrderKey);
  const items = container.get(listItemsKey);
  if (!(order instanceof Y.Array) || !(items instanceof Y.Map)) return [];
  const stored = items as Y.Map<unknown>;
  return readOrder(order as Y.Array<unknown>).flatMap((id) =>
    stored.has(id) ? [readEntry(stored.get(id), item)] : [],
  );
}
