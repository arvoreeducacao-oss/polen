import {
  cellAddress,
  cellToUniver,
  parseCell,
  type Cell,
  type UniverCell,
  type UniverSheet,
  type UniverWorkbook,
} from "@polen/shared/spreadsheet";
import { cellTarget } from "./changed-cells.ts";

export type CellMatrix = Record<number, Record<number, UniverCell | null>>;

export type SheetCellPatch = {
  sheetId: string;
  cleared: CellMatrix;
  written: CellMatrix;
  targets: string[];
};

function cellsOf(sheet: UniverSheet): Map<string, { row: number; column: number; cell: UniverCell }> {
  const cells = new Map<string, { row: number; column: number; cell: UniverCell }>();
  for (const [row, columns] of Object.entries(sheet.cellData ?? {})) {
    for (const [column, cell] of Object.entries(columns)) {
      cells.set(`${row}:${column}`, { row: Number(row), column: Number(column), cell });
    }
  }
  return cells;
}

function comparable(cell: UniverCell): UniverCell {
  if (!cell.f) return cell;
  const { v: _value, t: _type, ...rest } = cell;
  return rest;
}

function sameCell(left: UniverCell, right: UniverCell): boolean {
  return JSON.stringify(comparable(left)) === JSON.stringify(comparable(right));
}

function put(matrix: CellMatrix, row: number, column: number, cell: UniverCell | null): void {
  matrix[row] ??= {};
  matrix[row][column] = cell;
}

function sheetPatch(sheetId: string, shown: UniverSheet, next: UniverSheet): SheetCellPatch | null {
  const before = cellsOf(shown);
  const after = cellsOf(next);
  const cleared: CellMatrix = {};
  const written: CellMatrix = {};
  const targets: string[] = [];
  for (const [key, { row, column, cell }] of after) {
    const old = before.get(key);
    if (old && sameCell(old.cell, cell)) continue;
    if (old) put(cleared, row, column, null);
    put(written, row, column, cell);
    targets.push(cellTarget(sheetId, cellAddress({ row, column })));
  }
  for (const [key, { row, column }] of before) {
    if (!after.has(key)) put(cleared, row, column, null);
  }
  if (Object.keys(cleared).length === 0 && targets.length === 0) return null;
  return { sheetId, cleared, written, targets };
}

export function cellPatches(shown: UniverWorkbook, next: UniverWorkbook): SheetCellPatch[] | null {
  if (JSON.stringify(shown.sheetOrder) !== JSON.stringify(next.sheetOrder)) return null;
  const patches: SheetCellPatch[] = [];
  for (const sheetId of next.sheetOrder) {
    const before = shown.sheets[sheetId];
    const after = next.sheets[sheetId];
    if (!before || !after) return null;
    const patch = sheetPatch(sheetId, before, after);
    if (patch) patches.push(patch);
  }
  return patches;
}

export function cellChangesPatch(
  sheetId: string,
  changes: readonly { address: string; cell: Cell | null }[],
): SheetCellPatch | null {
  const cleared: CellMatrix = {};
  const written: CellMatrix = {};
  const targets: string[] = [];
  for (const { address, cell } of changes) {
    const position = parseCell(address);
    if (!position) continue;
    put(cleared, position.row, position.column, null);
    if (cell) put(written, position.row, position.column, cellToUniver(cell));
    targets.push(cellTarget(sheetId, address));
  }
  return targets.length > 0 ? { sheetId, cleared, written, targets } : null;
}
