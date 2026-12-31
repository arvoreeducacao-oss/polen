import type { Doc } from "yjs";
import {
  idsOfCellKey,
  insertShownLines,
  liveRoomSnapshot,
  liveSheetLines,
  liveWorkbookOf,
  removeShownLines,
  workbookOfLive,
  writeLiveRoomChange,
  type LiveLineAxis,
  type LiveRoomSnapshot,
} from "@polen/shared/live-room";
import {
  cellAddress,
  columnLetters,
  maxSheetNameLength,
  maxWorkbookSheets,
  parseCell,
  Workbook,
  type Cell,
  type Sheet,
} from "@polen/shared/spreadsheet";

type LiveSheet = ReturnType<typeof liveWorkbookOf>["sheets"][number];
type Lines = Record<LiveLineAxis, string[]>;
type Size = Record<LiveLineAxis, number>;

export type LineName = { label: string; number: number };
export type SheetField = { key: string; text: string };

export type SheetCellChange = {
  kind: "cell";
  sheetId: string;
  rowId: string;
  columnId: string;
  row: LineName;
  column: LineName;
  copy: string | null;
  now: string | null;
};

export type SheetLineChange = {
  kind: "row" | "column";
  sheetId: string;
  lineId: string;
  name: LineName;
  copy: SheetField[] | null;
  now: SheetField[] | null;
};

export type SheetAddedChange = {
  kind: "sheet";
  sheetId: string;
  name: string;
  copy: SheetField[] | null;
  now: SheetField[] | null;
};

export type SheetChange = SheetCellChange | SheetLineChange | SheetAddedChange;

export type SheetCopyComparison = { mine: SheetChange[]; later: SheetChange[] };

export const maxLaterChanges = 50;
const maxLineFields = 8;
const maxPairedLines = 250_000;
const similarShare = 0.5;
const labelColumns = 4;
const axes: readonly LiveLineAxis[] = ["rows", "columns"];
const referencePattern = /\$?[A-Za-z]{1,3}\$?\d+/g;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stableText(value: unknown): string {
  if (!isRecord(value)) return value === undefined || value === null ? "" : JSON.stringify(value);
  const entries = Object.entries(value)
    .filter(([, inner]) => inner !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return entries.length === 0 ? "" : `{${entries.map(([key, inner]) => `${key}:${stableText(inner)}`).join(",")}}`;
}

function sameCell(left: unknown, right: unknown): boolean {
  return stableText(left) === stableText(right);
}

type Entry = { row: number; column: number; cell: Cell; print: string };
type SheetIndex = { size: Size } & Record<LiveLineAxis, Map<number, Entry[]>>;

const sheetIndexes = new WeakMap<Sheet, SheetIndex>();
const noPrints: readonly string[] = [];

function cellPrint(cell: Cell): string {
  if (cell.formula !== undefined) return cell.formula.replace(referencePattern, "#");
  return cell.value === undefined ? "" : JSON.stringify(cell.value);
}

function indexOf(sheet: Sheet): SheetIndex {
  const known = sheetIndexes.get(sheet);
  if (known) return known;
  const index: SheetIndex = { size: { rows: 0, columns: 0 }, rows: new Map(), columns: new Map() };
  for (const [address, cell] of Object.entries(sheet.cells)) {
    const at = parseCell(address);
    if (!at) continue;
    const entry = { row: at.row, column: at.column, cell, print: cellPrint(cell) };
    index.size.rows = Math.max(index.size.rows, at.row + 1);
    index.size.columns = Math.max(index.size.columns, at.column + 1);
    for (const axis of axes) {
      const line = axis === "rows" ? at.row : at.column;
      const entries = index[axis].get(line);
      if (entries) entries.push(entry);
      else index[axis].set(line, [entry]);
    }
  }
  for (const entries of index.rows.values()) entries.sort((left, right) => left.column - right.column);
  for (const entries of index.columns.values()) entries.sort((left, right) => left.row - right.row);
  sheetIndexes.set(sheet, index);
  return index;
}

function sizeOf(sheet: Sheet): Size {
  return indexOf(sheet).size;
}

function lineVectors(sheet: Sheet, axis: LiveLineAxis, ranks: ReadonlyMap<number, number> | null): string[][] {
  const index = indexOf(sheet);
  return Array.from({ length: index.size[axis] }, (_, at) => {
    const entries = index[axis].get(at);
    if (!entries) return noPrints as string[];
    return entries.flatMap((entry) => {
      if (!entry.print) return [];
      if (!ranks) return [entry.print];
      const rank = ranks.get(axis === "rows" ? entry.column : entry.row);
      return rank === undefined ? [] : [`${rank}\u0002${entry.print}`];
    });
  });
}

function similar(left: readonly string[], right: readonly string[]): boolean {
  const filled = (vector: readonly string[]) => vector.filter(Boolean);
  const [a, b] = [filled(left), filled(right)];
  if (a.length === 0 || b.length === 0) return a.length === b.length;
  const counts = new Map<string, number>();
  for (const value of a) counts.set(value, (counts.get(value) ?? 0) + 1);
  let shared = 0;
  for (const value of b) {
    const left = counts.get(value) ?? 0;
    if (left === 0) continue;
    counts.set(value, left - 1);
    shared += 1;
  }
  return shared / Math.max(a.length, b.length) >= similarShare;
}

function increasingPairs(pairs: readonly [number, number][]): [number, number][] {
  const tails: number[] = [];
  const previous: number[] = [];
  for (const [index, [, target]] of pairs.entries()) {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((pairs[tails[middle] ?? 0]?.[1] ?? 0) < target) low = middle + 1;
      else high = middle;
    }
    previous[index] = low > 0 ? (tails[low - 1] ?? -1) : -1;
    tails[low] = index;
  }
  const chain: [number, number][] = [];
  for (let at = tails.at(-1) ?? -1; at >= 0; at = previous[at] ?? -1) {
    const pair = pairs[at];
    if (pair) chain.unshift(pair);
  }
  return chain;
}

export function alignLines(before: readonly string[][], after: readonly string[][]): number[] {
  const keyOf = (vector: readonly string[]) => (vector.some(Boolean) ? vector.join("\u0001") : "");
  const keysBefore = before.map(keyOf);
  const keysAfter = after.map(keyOf);
  const mapped = Array.from({ length: before.length }, () => -1);
  const countsOf = (keys: readonly string[]) => {
    const counts = new Map<string, number>();
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
    return counts;
  };
  const countBefore = countsOf(keysBefore);
  const countAfter = countsOf(keysAfter);
  const uniqueAfter = new Map<string, number>();
  keysAfter.forEach((key, index) => {
    if (key && countAfter.get(key) === 1) uniqueAfter.set(key, index);
  });
  const candidates: [number, number][] = [];
  keysBefore.forEach((key, index) => {
    const target = key && countBefore.get(key) === 1 ? uniqueAfter.get(key) : undefined;
    if (target !== undefined) candidates.push([index, target]);
  });

  const pairGap = (startBefore: number, endBefore: number, startAfter: number, endAfter: number) => {
    const width = endAfter - startAfter;
    const height = endBefore - startBefore;
    const alike = new Uint8Array(height * width);
    const table = Array.from({ length: height + 1 }, () => new Uint32Array(width + 1));
    for (let row = height - 1; row >= 0; row -= 1) {
      const here = table[row] ?? new Uint32Array(width + 1);
      const below = table[row + 1] ?? new Uint32Array(width + 1);
      for (let column = width - 1; column >= 0; column -= 1) {
        const isAlike = similar(before[startBefore + row] ?? [], after[startAfter + column] ?? []);
        alike[row * width + column] = isAlike ? 1 : 0;
        here[column] = Math.max(isAlike ? (below[column + 1] ?? 0) + 1 : 0, below[column] ?? 0, here[column + 1] ?? 0);
      }
    }
    const pairs: [number, number][] = [];
    let row = 0;
    let column = 0;
    while (row < height && column < width) {
      const best = table[row]?.[column] ?? 0;
      if (alike[row * width + column] === 1 && best === (table[row + 1]?.[column + 1] ?? 0) + 1) {
        pairs.push([startBefore + row, startAfter + column]);
        row += 1;
        column += 1;
      } else if ((table[row + 1]?.[column] ?? 0) === best) row += 1;
      else column += 1;
    }
    return pairs;
  };

  const fillGap = (startBefore: number, endBefore: number, startAfter: number, endAfter: number, pair: boolean) => {
    while (startBefore < endBefore && startAfter < endAfter && keysBefore[startBefore] === keysAfter[startAfter]) {
      mapped[startBefore++] = startAfter++;
    }
    while (endBefore > startBefore && endAfter > startAfter && keysBefore[endBefore - 1] === keysAfter[endAfter - 1]) {
      mapped[--endBefore] = --endAfter;
    }
    const height = endBefore - startBefore;
    const width = endAfter - startAfter;
    if (height === 0 || width === 0) return;
    if (height === width) {
      for (let offset = 0; offset < height; offset += 1) mapped[startBefore + offset] = startAfter + offset;
      return;
    }
    if (!pair || height * width > maxPairedLines) return;
    let [fromBefore, fromAfter] = [startBefore, startAfter];
    for (const [at, target] of [...pairGap(startBefore, endBefore, startAfter, endAfter), [endBefore, endAfter]]) {
      if (at === undefined || target === undefined) continue;
      fillGap(fromBefore, at, fromAfter, target, false);
      if (at < endBefore) mapped[at] = target;
      [fromBefore, fromAfter] = [at + 1, target + 1];
    }
  };

  let [fromBefore, fromAfter] = [0, 0];
  for (const [at, target] of [...increasingPairs(candidates), [before.length, after.length] as [number, number]]) {
    fillGap(fromBefore, at, fromAfter, target, true);
    if (at < before.length) mapped[at] = target;
    [fromBefore, fromAfter] = [at + 1, target + 1];
  }
  return mapped;
}

type Alignment = Record<LiveLineAxis, number[]>;

function alignSheets(before: Sheet, after: Sheet): Alignment {
  const ranksOf = (map: readonly number[]) => {
    const pairs = map.flatMap((target, index) => (target >= 0 ? [[index, target] as const] : []));
    if (pairs.length === 0) return [null, null] as const;
    return [
      new Map(pairs.map(([index], rank) => [index, rank])),
      new Map(pairs.map(([, target], rank) => [target, rank])),
    ] as const;
  };
  const [columnsBefore, columnsAfter] = ranksOf(
    alignLines(lineVectors(before, "columns", null), lineVectors(after, "columns", null)),
  );
  const rows = alignLines(lineVectors(before, "rows", columnsBefore), lineVectors(after, "rows", columnsAfter));
  const [rowsBefore, rowsAfter] = ranksOf(rows);
  const columns = alignLines(lineVectors(before, "columns", rowsBefore), lineVectors(after, "columns", rowsAfter));
  return { rows, columns };
}

function uniqueIds(ids: readonly string[]): string[] {
  return [...new Set(ids)];
}

function withTail(ids: string[], room: readonly string[]): string[] {
  const present = new Map(room.map((id, index) => [id, index]));
  const last = ids.findLast((id) => present.has(id));
  const start = last === undefined ? 0 : (present.get(last) ?? -1) + 1;
  return [...ids, ...room.slice(start)];
}

function displayOf(cell: Cell | undefined): string {
  if (!cell) return "";
  if (cell.formula !== undefined) return cell.formula;
  return cell.value === undefined ? "" : String(cell.value);
}

function cellAt(sheet: Sheet, row: number, column: number): Cell | undefined {
  return Object.hasOwn(sheet.cells, cellAddress({ row, column }))
    ? sheet.cells[cellAddress({ row, column })]
    : undefined;
}

function rowName(sheet: Sheet, row: number): LineName {
  for (let column = 0; column < labelColumns; column += 1) {
    const value = cellAt(sheet, row, column)?.value;
    if (typeof value === "string" && value.trim()) return { label: value.trim(), number: row + 1 };
  }
  return { label: "", number: row + 1 };
}

function columnName(sheet: Sheet, column: number, row: number | null): LineName {
  const header = row === 0 ? undefined : cellAt(sheet, 0, column)?.value;
  const label = typeof header === "string" && header.trim() ? header.trim() : columnLetters(column);
  return { label, number: column + 1 };
}

function lineFields(sheet: Sheet, axis: LiveLineAxis, at: number): SheetField[] {
  const fields: SheetField[] = [];
  for (const { row, column, cell } of indexOf(sheet)[axis].get(at) ?? []) {
    if (fields.length >= maxLineFields) break;
    const text = displayOf(cell);
    if (!text) continue;
    const key = axis === "rows" ? columnName(sheet, column, row).label : rowName(sheet, row).label || String(row + 1);
    fields.push({ key, text });
  }
  return fields;
}

function sheetFields(sheet: Sheet): SheetField[] {
  return Object.entries(sheet.cells)
    .flatMap(([address, cell]) => {
      const at = parseCell(address);
      const text = displayOf(cell);
      return at && text ? [{ at, field: { key: address, text } }] : [];
    })
    .sort((left, right) => left.at.row - right.at.row || left.at.column - right.at.column)
    .slice(0, maxLineFields)
    .map(({ field }) => field);
}

type SheetPlan = {
  id: string;
  base: Sheet;
  copy: Sheet;
  now: Sheet;
  room: Lines;
  baseLines: Lines;
  copyLines: Lines;
  baseSize: Size;
  copySize: Size;
  added: Record<LiveLineAxis, Set<string>>;
  removed: Record<LiveLineAxis, string[]>;
};

type CopyPlan = {
  sheets: SheetPlan[];
  addedSheets: Sheet[];
  encodedBase: Map<string, LiveSheet>;
  encodedCopy: Map<string, LiveSheet>;
  roomCells: Map<string, Record<string, unknown>>;
};

function encode(workbook: Workbook, lines: ReadonlyMap<string, Lines>): Map<string, LiveSheet> {
  const encoded = liveWorkbookOf(workbook, {
    sheets: workbook.sheets.map((sheet) => ({
      id: sheet.id,
      name: sheet.name,
      rows: lines.get(sheet.id)?.rows ?? [],
      columns: lines.get(sheet.id)?.columns ?? [],
      cells: {},
    })),
  });
  return new Map(encoded.sheets.map((sheet) => [sheet.id, sheet]));
}

function storedSheets(stored: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(stored.sheets) ? stored.sheets.filter(isRecord) : [];
}

function planOf(base: Workbook, copy: Workbook, room: LiveRoomSnapshot): CopyPlan | null {
  const now = Workbook.safeParse(room.content);
  if (room.kind !== "spreadsheet" || !now.success) return null;
  const roomLines = liveSheetLines(room);
  const baseSheets = new Map(base.sheets.map((sheet) => [sheet.id, sheet]));
  const nowSheets = new Map(now.data.sheets.map((sheet) => [sheet.id, sheet]));
  const sheets: SheetPlan[] = [];
  const addedSheets: Sheet[] = [];
  for (const copySheet of copy.sheets) {
    const baseSheet = baseSheets.get(copySheet.id);
    const nowSheet = nowSheets.get(copySheet.id);
    const lines = roomLines.get(copySheet.id);
    if (!baseSheet) {
      if (!nowSheet) addedSheets.push(copySheet);
      continue;
    }
    if (!nowSheet || !lines) continue;
    const roomOrder: Lines = { rows: uniqueIds(lines.rows), columns: uniqueIds(lines.columns) };
    const toRoom = alignSheets(baseSheet, nowSheet);
    const toCopy = alignSheets(baseSheet, copySheet);
    const baseSize = sizeOf(baseSheet);
    const copySize = sizeOf(copySheet);
    const plan: SheetPlan = {
      id: copySheet.id,
      base: baseSheet,
      copy: copySheet,
      now: nowSheet,
      room: roomOrder,
      baseLines: { rows: [], columns: [] },
      copyLines: { rows: [], columns: [] },
      baseSize,
      copySize,
      added: { rows: new Set(), columns: new Set() },
      removed: { rows: [], columns: [] },
    };
    for (const axis of axes) {
      const prefix = axis === "rows" ? "r" : "c";
      const baseIds = Array.from({ length: baseSize[axis] }, (_, index) => {
        const target = toRoom[axis][index] ?? -1;
        return (target >= 0 ? roomOrder[axis][target] : undefined) ?? `base-${prefix}${index}`;
      });
      const fromBase = new Map<number, number>();
      toCopy[axis].forEach((target, index) => {
        if (target >= 0) fromBase.set(target, index);
      });
      const copyIds = Array.from({ length: copySize[axis] }, (_, index) => {
        const source = fromBase.get(index);
        return source === undefined ? `copy-${prefix}${index}` : (baseIds[source] ?? `copy-${prefix}${index}`);
      });
      const present = new Set(roomOrder[axis]);
      const kept = new Set(copyIds);
      plan.added[axis] = new Set(copyIds.filter((id) => id.startsWith("copy-")));
      plan.removed[axis] = baseIds.filter((id) => present.has(id) && !kept.has(id));
      plan.baseLines[axis] = withTail(baseIds, roomOrder[axis]);
      plan.copyLines[axis] = withTail(copyIds, roomOrder[axis]);
    }
    sheets.push(plan);
  }
  const linesOf = (pick: (plan: SheetPlan) => Lines) => new Map(sheets.map((plan) => [plan.id, pick(plan)]));
  return {
    sheets,
    addedSheets,
    encodedBase: encode(
      base,
      linesOf((plan) => plan.baseLines),
    ),
    encodedCopy: encode(
      copy,
      linesOf((plan) => plan.copyLines),
    ),
    roomCells: new Map(
      storedSheets(room.stored).flatMap((sheet) =>
        typeof sheet.id === "string" && isRecord(sheet.cells) ? [[sheet.id, sheet.cells] as const] : [],
      ),
    ),
  };
}

function cellKeysOf(...sources: (Record<string, unknown> | undefined)[]): Set<string> {
  return new Set(sources.flatMap((cells) => Object.keys(cells ?? {})));
}

function compareSheet(plan: SheetPlan, copyPlan: CopyPlan, mine: SheetChange[], later: SheetChange[]): void {
  const baseCells = copyPlan.encodedBase.get(plan.id)?.cells ?? {};
  const copyCells = copyPlan.encodedCopy.get(plan.id)?.cells ?? {};
  const roomCells = copyPlan.roomCells.get(plan.id) ?? {};
  const roomAt = {
    rows: new Map(plan.room.rows.map((id, at) => [id, at])),
    columns: new Map(plan.room.columns.map((id, at) => [id, at])),
  };
  const copyAt = {
    rows: new Map(plan.copyLines.rows.map((id, at) => [id, at])),
    columns: new Map(plan.copyLines.columns.map((id, at) => [id, at])),
  };
  const baseKnown = {
    rows: new Set(plan.baseLines.rows.slice(0, plan.baseSize.rows)),
    columns: new Set(plan.baseLines.columns.slice(0, plan.baseSize.columns)),
  };
  const occupied = indexOf(plan.now);
  const kindOf = (axis: LiveLineAxis) => (axis === "rows" ? "row" : "column");
  const nameOf = (sheet: Sheet, axis: LiveLineAxis, at: number) =>
    axis === "rows" ? rowName(sheet, at) : columnName(sheet, at, null);

  for (const axis of axes) {
    for (const lineId of plan.added[axis]) {
      const at = copyAt[axis].get(lineId) ?? 0;
      mine.push({
        kind: kindOf(axis),
        sheetId: plan.id,
        lineId,
        name: nameOf(plan.copy, axis, at),
        copy: lineFields(plan.copy, axis, at),
        now: null,
      });
    }
    for (const lineId of plan.removed[axis]) {
      const at = roomAt[axis].get(lineId) ?? 0;
      mine.push({
        kind: kindOf(axis),
        sheetId: plan.id,
        lineId,
        name: nameOf(plan.now, axis, at),
        copy: null,
        now: lineFields(plan.now, axis, at),
      });
    }
  }

  const touched = new Set<string>();
  for (const key of cellKeysOf(copyCells, baseCells)) {
    const ids = idsOfCellKey(key);
    if (!ids || plan.added.rows.has(ids.rowId) || plan.added.columns.has(ids.columnId)) continue;
    const row = copyAt.rows.get(ids.rowId);
    const column = copyAt.columns.get(ids.columnId);
    if (row === undefined || column === undefined) continue;
    if (sameCell(copyCells[key], baseCells[key]) || sameCell(copyCells[key], roomCells[key])) continue;
    const roomRow = roomAt.rows.get(ids.rowId);
    const roomColumn = roomAt.columns.get(ids.columnId);
    touched.add(key);
    mine.push({
      kind: "cell",
      sheetId: plan.id,
      rowId: ids.rowId,
      columnId: ids.columnId,
      row: rowName(plan.copy, row),
      column: columnName(plan.copy, column, row),
      copy: displayOf(cellAt(plan.copy, row, column)),
      now: roomRow === undefined || roomColumn === undefined ? null : displayOf(cellAt(plan.now, roomRow, roomColumn)),
    });
  }

  for (const axis of axes) {
    for (const [at, lineId] of plan.room[axis].entries()) {
      if (later.length >= maxLaterChanges) return;
      if (baseKnown[axis].has(lineId) || !occupied[axis].has(at)) continue;
      later.push({
        kind: kindOf(axis),
        sheetId: plan.id,
        lineId,
        name: nameOf(plan.now, axis, at),
        copy: null,
        now: lineFields(plan.now, axis, at),
      });
    }
  }
  for (const key of cellKeysOf(roomCells, baseCells)) {
    if (later.length >= maxLaterChanges) return;
    const ids = idsOfCellKey(key);
    if (!ids || touched.has(key)) continue;
    const roomRow = roomAt.rows.get(ids.rowId);
    const roomColumn = roomAt.columns.get(ids.columnId);
    if (roomRow === undefined || roomColumn === undefined) continue;
    if (!baseKnown.rows.has(ids.rowId) || !baseKnown.columns.has(ids.columnId)) continue;
    if (sameCell(roomCells[key], baseCells[key]) || sameCell(roomCells[key], copyCells[key])) continue;
    const row = copyAt.rows.get(ids.rowId);
    const column = copyAt.columns.get(ids.columnId);
    later.push({
      kind: "cell",
      sheetId: plan.id,
      rowId: ids.rowId,
      columnId: ids.columnId,
      row: rowName(plan.now, roomRow),
      column: columnName(plan.now, roomColumn, roomRow),
      copy: row === undefined || column === undefined ? null : displayOf(cellAt(plan.copy, row, column)),
      now: displayOf(cellAt(plan.now, roomRow, roomColumn)),
    });
  }
}

function comparePlan(plan: CopyPlan): SheetCopyComparison {
  const mine: SheetChange[] = [];
  const later: SheetChange[] = [];
  for (const sheet of plan.sheets) compareSheet(sheet, plan, mine, later);
  for (const sheet of plan.addedSheets) {
    mine.push({ kind: "sheet", sheetId: sheet.id, name: sheet.name, copy: sheetFields(sheet), now: null });
  }
  return { mine, later };
}

export function compareSheetCopy(base: Workbook, copy: Workbook, room: LiveRoomSnapshot): SheetCopyComparison {
  const plan = planOf(base, copy, room);
  return plan ? comparePlan(plan) : { mine: [], later: [] };
}

function insertAt(order: readonly string[], ids: readonly string[], start: number, end: number): number {
  const present = new Set(order);
  for (let index = start - 1; index >= 0; index -= 1) {
    const id = ids[index];
    if (id !== undefined && present.has(id)) return order.indexOf(id) + 1;
  }
  for (let index = end; index < ids.length; index += 1) {
    const id = ids[index];
    if (id !== undefined && present.has(id)) return order.indexOf(id);
  }
  return 0;
}

function freeName(name: string, taken: Set<string>): string {
  if (!taken.has(name.toLowerCase())) return name;
  for (let count = 2; ; count += 1) {
    const suffix = ` (${count})`;
    const candidate = `${name.slice(0, maxSheetNameLength - suffix.length)}${suffix}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

export function bringSheetCopy(doc: Doc, base: Workbook, copy: Workbook, origin: unknown = null): boolean {
  const first = liveRoomSnapshot(doc);
  const plan = first ? planOf(base, copy, first) : null;
  if (!first || !plan) return false;
  let shown: LiveRoomSnapshot = first;
  const real = new Map<string, string>();
  const orderOf = (sheetId: string, axis: LiveLineAxis) => liveSheetLines(shown).get(sheetId)?.[axis] ?? [];
  for (const sheet of plan.sheets) {
    for (const axis of axes) {
      for (const id of sheet.removed[axis]) {
        const at = orderOf(sheet.id, axis).indexOf(id);
        if (at >= 0) shown = removeShownLines(doc, shown, sheet.id, axis, at, 1, origin);
      }
      const ids = sheet.copyLines[axis].slice(0, sheet.copySize[axis]);
      for (let start = 0; start < ids.length;) {
        if (!sheet.added[axis].has(ids[start] ?? "")) {
          start += 1;
          continue;
        }
        let end = start;
        while (end < ids.length && sheet.added[axis].has(ids[end] ?? "")) end += 1;
        const known = ids.map((id) => real.get(id) ?? id);
        const at = insertAt(orderOf(sheet.id, axis), known, start, end);
        shown = insertShownLines(doc, shown, sheet.id, axis, at, end - start, origin);
        orderOf(sheet.id, axis)
          .slice(at, at + end - start)
          .forEach((id, offset) => {
            const temporary = ids[start + offset];
            if (temporary !== undefined) real.set(temporary, id);
          });
        start = end;
      }
    }
  }

  const lines = new Map(
    plan.sheets.map((sheet) => [
      sheet.id,
      {
        rows: sheet.copyLines.rows.map((id) => real.get(id) ?? id),
        columns: sheet.copyLines.columns.map((id) => real.get(id) ?? id),
      },
    ]),
  );
  const encoded = encode(copy, lines);
  const fresh = comparePlan(plan).mine;
  const placed = new Map<string, Set<string>>();
  for (const change of fresh) {
    if (change.kind !== "cell" || change.now === null) continue;
    const keys = placed.get(change.sheetId) ?? new Set<string>();
    keys.add(`${change.rowId}:${change.columnId}`);
    placed.set(change.sheetId, keys);
  }
  const addedIds = new Set(real.values());
  const sheets = storedSheets(shown.stored).map((stored) => {
    const id = typeof stored.id === "string" ? stored.id : "";
    const source = encoded.get(id);
    if (!source || !lines.has(id)) return stored;
    const cells: Record<string, unknown> = { ...(isRecord(stored.cells) ? stored.cells : {}) };
    const keys = new Set(placed.get(id) ?? []);
    for (const key of Object.keys(source.cells)) {
      const ids = idsOfCellKey(key);
      if (ids && (addedIds.has(ids.rowId) || addedIds.has(ids.columnId))) keys.add(key);
    }
    for (const key of keys) {
      const value = Object.hasOwn(source.cells, key) ? source.cells[key] : undefined;
      if (value && Object.keys(value).length > 0) cells[key] = value;
      else delete cells[key];
    }
    const settings = (key: "rowSettings" | "columnSettings") => {
      const current = isRecord(stored[key]) ? stored[key] : {};
      const added = Object.entries(source[key] ?? {}).filter(([lineId]) => addedIds.has(lineId));
      return added.length > 0 ? { [key]: { ...current, ...Object.fromEntries(added) } } : {};
    };
    return { ...stored, cells, ...settings("rowSettings"), ...settings("columnSettings") };
  });
  const taken = new Set(sheets.map((sheet) => String(sheet.name ?? "").toLowerCase()));
  let left = 0;
  for (const sheet of plan.addedSheets) {
    const source = encoded.get(sheet.id);
    if (!source || sheets.length >= maxWorkbookSheets) {
      left += 1;
      continue;
    }
    const name = freeName(sheet.name, taken);
    taken.add(name.toLowerCase());
    sheets.push({ ...source, name });
  }
  const content = workbookOfLive({ ...shown.stored, sheets });
  return writeLiveRoomChange(doc, shown, content, origin) !== null && left === 0;
}
