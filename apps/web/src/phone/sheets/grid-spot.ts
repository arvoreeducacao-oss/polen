import type { GridRange } from "../../screens/work/editable/spreadsheet/sheet-shortcuts.ts";
import type { Point } from "../zoom-view.ts";

export type GridLines = {
  header: number;
  frozen: number;
  scroll: number;
  count: number;
  sizeOf: (index: number) => number;
};

export type GridShape = { zoom: number; rows: GridLines; columns: GridLines };
export type GridSpot = { row: number | null; column: number | null };

function lineAt(place: number, { header, frozen, scroll, count, sizeOf }: GridLines): number | null {
  if (place < header) return null;
  let edge = header;
  for (let index = 0; index < count; index += 1) {
    edge += sizeOf(index);
    if (place < (index < frozen ? edge : edge - scroll)) return index;
  }
  return Math.max(0, count - 1);
}

export function spotAt(point: Point, { zoom, rows, columns }: GridShape): GridSpot {
  return { row: lineAt(point.y / zoom, rows), column: lineAt(point.x / zoom, columns) };
}

function span(from: number | null, to: number | null, count: number): { start: number; end: number } {
  if (from === null) return { start: 0, end: Math.max(0, count - 1) };
  const other = to ?? 0;
  return { start: Math.min(from, other), end: Math.max(from, other) };
}

export function rangeBetween(from: GridSpot, to: GridSpot, limits: { rows: number; columns: number }): GridRange {
  const rows = span(from.row, to.row, limits.rows);
  const columns = span(from.column, to.column, limits.columns);
  return { startRow: rows.start, endRow: rows.end, startColumn: columns.start, endColumn: columns.end };
}

function joined(one: GridRange, other: GridRange): GridRange {
  return {
    startRow: Math.min(one.startRow, other.startRow),
    endRow: Math.max(one.endRow, other.endRow),
    startColumn: Math.min(one.startColumn, other.startColumn),
    endColumn: Math.max(one.endColumn, other.endColumn),
  };
}

export function sameRange(one: GridRange, other: GridRange): boolean {
  return (
    one.startRow === other.startRow &&
    one.endRow === other.endRow &&
    one.startColumn === other.startColumn &&
    one.endColumn === other.endColumn
  );
}

export function aroundMerges(range: GridRange, mergesIn: (range: GridRange) => readonly GridRange[]): GridRange {
  let around = range;
  for (;;) {
    const wider = mergesIn(around).reduce(joined, around);
    if (sameRange(wider, around)) return around;
    around = wider;
  }
}

export function scrollToShow(line: { start: number; size: number }, room: { from: number; to: number }): number {
  if (line.start < room.from) return line.start - room.from;
  const over = line.start + line.size - room.to;
  return over > 0 ? Math.min(over, line.start - room.from) : 0;
}

const pullEdge = 44;
const fastestPull = 0.7;

export function pullAt(place: number, room: { from: number; to: number }): number {
  const before = room.from + pullEdge - place;
  if (before > 0) return -Math.min(1, before / pullEdge) * fastestPull;
  const after = place - (room.to - pullEdge);
  return after > 0 ? Math.min(1, after / pullEdge) * fastestPull : 0;
}
