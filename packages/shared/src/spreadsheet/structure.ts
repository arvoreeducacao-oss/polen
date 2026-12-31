import {
  cellAddress,
  columnIndex,
  columnLetters,
  parseCell,
  parseRange,
  rangeAddress,
  type CellPosition,
} from "./address.ts";
import { sheetReference } from "./formulas.ts";
import {
  lineLimit,
  rewriteFormulaReferences,
  shiftReference,
  shiftSpan,
  type FormulaCache,
  type LineAxis,
  type LineChange,
} from "./references.ts";
import type { Cell, ColumnSettings, RowSettings, Sheet, Workbook } from "./workbook.ts";

export const maxFrozenRows = 1_000;
export const maxFrozenColumns = 200;

export class StructureError extends Error {}

export type LinesMoved = { lostReferences: string[] };

function lineOfPosition(position: CellPosition, axis: LineAxis): number {
  return axis === "rows" ? position.row : position.column;
}

function withLine(position: CellPosition, axis: LineAxis, line: number): CellPosition {
  return axis === "rows" ? { ...position, row: line } : { ...position, column: line };
}

function lineAfter(line: number, change: LineChange): number | null {
  return shiftSpan({ first: line, last: line }, change)?.first ?? null;
}

function axisNoun(axis: LineAxis): string {
  return axis === "rows" ? "row" : "column";
}

function moveCells(sheet: Sheet, change: LineChange, maxCopiedStyles: number): Record<string, Cell> {
  const { axis } = change;
  const limit = lineLimit(axis);
  const cells: Record<string, Cell> = {};
  const styledBefore: [CellPosition, NonNullable<Cell["style"]>][] = [];
  for (const [address, cell] of Object.entries(sheet.cells)) {
    const position = parseCell(address);
    if (!position) continue;
    const line = lineOfPosition(position, axis);
    if (change.type === "insert" && cell.style && line === change.at - 1) styledBefore.push([position, cell.style]);
    const next = lineAfter(line, change);
    if (next === null) continue;
    if (next >= limit) throw new StructureError(`This would push cells past the last ${axisNoun(axis)} of the sheet.`);
    cells[cellAddress(withLine(position, axis, next))] = cell;
  }
  if (change.type !== "insert") return cells;
  let copied = 0;
  for (const [position, style] of styledBefore) {
    copied += change.count;
    if (copied > maxCopiedStyles) {
      throw new StructureError(`Insert fewer ${axis} at once: the new ${axis} copy the formatting next to them.`);
    }
    for (let offset = 0; offset < change.count; offset += 1) {
      cells[cellAddress(withLine(position, axis, change.at + offset))] = { style: structuredClone(style) };
    }
  }
  return cells;
}

type LineSettings = RowSettings | ColumnSettings;

function moveSettings<Settings extends LineSettings>(
  record: Record<string, Settings> | undefined,
  change: LineChange,
  lineOfKey: (key: string) => number | null,
  keyOfLine: (line: number) => string,
  sizeOf: (settings: Settings) => Settings,
): Record<string, Settings> | undefined {
  if (!record) return undefined;
  const limit = lineLimit(change.axis);
  const moved: Record<string, Settings> = {};
  for (const [key, settings] of Object.entries(record)) {
    const line = lineOfKey(key);
    const next = line === null ? null : lineAfter(line, change);
    if (next === null || next >= limit) continue;
    moved[keyOfLine(next)] = settings;
  }
  if (change.type === "insert") {
    const anchor = record[keyOfLine(change.at)];
    const size = anchor ? sizeOf(anchor) : null;
    if (size && Object.keys(size).length > 0) {
      for (let offset = 0; offset < change.count && change.at + offset < limit; offset += 1) {
        moved[keyOfLine(change.at + offset)] = { ...size };
      }
    }
  }
  return Object.keys(moved).length > 0 ? moved : undefined;
}

function moveMerges(merges: string[] | undefined, change: LineChange): string[] | undefined {
  if (!merges) return undefined;
  const { axis } = change;
  const limit = lineLimit(axis);
  const kept: string[] = [];
  for (const text of merges) {
    const range = parseRange(text);
    if (!range) continue;
    const span = shiftSpan({ first: lineOfPosition(range.start, axis), last: lineOfPosition(range.end, axis) }, change);
    if (!span || span.first >= limit) continue;
    const moved = {
      start: withLine(range.start, axis, span.first),
      end: withLine(range.end, axis, Math.min(span.last, limit - 1)),
    };
    if (moved.start.row === moved.end.row && moved.start.column === moved.end.column) continue;
    kept.push(rangeAddress(moved));
  }
  return kept.length > 0 ? kept : undefined;
}

function moveFrozen(frozen: number, change: LineChange, most: number): number {
  if (frozen <= 0) return frozen;
  if (change.type === "insert") return change.at < frozen ? Math.min(most, frozen + change.count) : frozen;
  if (change.first >= frozen) return frozen;
  return Math.max(1, frozen - (Math.min(frozen, change.last + 1) - change.first));
}

function rewriteFormulas(workbook: Workbook, sheet: Sheet, change: LineChange, formulas: FormulaCache): string[] {
  const lost: string[] = [];
  const changedName = sheet.name.toLowerCase();
  for (const each of workbook.sheets) {
    const prefix = workbook.sheets.length > 1 ? sheetReference(each.name) : "";
    const pointsHereOnlyWithSheetName = each !== sheet;
    for (const [address, cell] of Object.entries(each.cells)) {
      if (cell.formula === undefined) continue;
      if (pointsHereOnlyWithSheetName && !cell.formula.includes("!")) continue;
      const rewritten = rewriteFormulaReferences(
        cell.formula,
        (reference) => {
          const target = reference.sheet === null ? each.name.toLowerCase() : reference.sheet.toLowerCase();
          return target === changedName ? shiftReference(reference, change) : reference;
        },
        formulas,
      );
      if (rewritten.formula !== cell.formula) cell.formula = rewritten.formula;
      if (rewritten.lost > 0) lost.push(`${prefix}${address}`);
    }
  }
  return lost;
}

export function moveSheetLines(
  workbook: Workbook,
  sheet: Sheet,
  change: LineChange,
  options: { maxCopiedStyles: number; formulas: FormulaCache },
): LinesMoved {
  sheet.cells = moveCells(sheet, change, options.maxCopiedStyles);
  const rows = moveSettings(
    change.axis === "rows" ? sheet.rows : undefined,
    change,
    (key) => Number(key) - 1,
    (line) => String(line + 1),
    (settings: RowSettings) => (settings.height ? { height: settings.height } : {}),
  );
  const columns = moveSettings(
    change.axis === "columns" ? sheet.columns : undefined,
    change,
    columnIndex,
    columnLetters,
    (settings: ColumnSettings) => (settings.width ? { width: settings.width } : {}),
  );
  if (change.axis === "rows") {
    if (rows) sheet.rows = rows;
    else delete sheet.rows;
  } else if (columns) sheet.columns = columns;
  else delete sheet.columns;
  const merges = moveMerges(sheet.merges, change);
  if (merges) sheet.merges = merges;
  else delete sheet.merges;
  if (sheet.frozen) {
    const frozen =
      change.axis === "rows"
        ? { ...sheet.frozen, rows: moveFrozen(sheet.frozen.rows, change, maxFrozenRows) }
        : { ...sheet.frozen, columns: moveFrozen(sheet.frozen.columns, change, maxFrozenColumns) };
    sheet.frozen = frozen;
  }
  return { lostReferences: rewriteFormulas(workbook, sheet, change, options.formulas) };
}
