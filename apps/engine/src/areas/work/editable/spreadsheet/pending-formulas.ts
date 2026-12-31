import {
  columnIndex,
  formulaOutsideStrings,
  parseCell,
  type Cell,
  type CellPosition,
  type Workbook,
} from "@polen/shared/spreadsheet";

export const pendingFormulaStyle = { color: "#7D8582" } as const;

export type WritePosition = { sheetIndex: number; row: number; column: number };

type Reference = { sheet: string | null; end: CellPosition };

const referencePattern =
  /(?<![A-Za-z0-9_.$'])(?:('(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_.]*)!)?\$?([A-Za-z]{1,3})\$?([0-9]+)(?::\$?([A-Za-z]{1,3})\$?([0-9]+))?(?![A-Za-z0-9_(!])/g;

function sheetNameOf(raw: string | undefined): string | null {
  if (!raw) return null;
  return raw.startsWith("'") ? raw.slice(1, -1).replaceAll("''", "'") : raw;
}

export function formulaReferences(formula: string): Reference[] {
  const references: Reference[] = [];
  for (const match of formulaOutsideStrings(formula).matchAll(referencePattern)) {
    const [, sheet, startColumn, startRow, endColumn, endRow] = match;
    const column = columnIndex((endColumn ?? startColumn)!.toUpperCase());
    const row = Number(endRow ?? startRow) - 1;
    if (column === null || row < 0) continue;
    references.push({ sheet: sheetNameOf(sheet), end: { row, column } });
  }
  return references;
}

function writtenYet(position: WritePosition, sheetIndex: number, cell: CellPosition): boolean {
  if (sheetIndex !== position.sheetIndex) return sheetIndex < position.sheetIndex;
  return cell.row < position.row || (cell.row === position.row && cell.column <= position.column);
}

export function waitsForCells(workbook: Workbook, sheetIndex: number, formula: string, position: WritePosition) {
  return formulaReferences(formula).some((reference) => {
    const target =
      reference.sheet === null
        ? sheetIndex
        : workbook.sheets.findIndex((sheet) => sheet.name.toLowerCase() === reference.sheet!.toLowerCase());
    return target < 0 || !writtenYet(position, target, reference.end);
  });
}

function shownAsText(cell: Cell & { formula: string }): Cell {
  return { value: cell.formula, style: { ...cell.style, ...pendingFormulaStyle } };
}

export function holdPendingFormulas(
  workbook: Workbook,
  position: WritePosition | null,
  options: { checkReferences: boolean },
): Workbook {
  if (!position) return workbook;
  let held = false;
  const sheets = workbook.sheets.map((sheet, sheetIndex) => {
    const cells: Record<string, Cell> = {};
    for (const [address, cell] of Object.entries(sheet.cells)) {
      const at = parseCell(address);
      const writing =
        at !== null && sheetIndex === position.sheetIndex && at.row === position.row && at.column === position.column;
      const pending =
        cell.formula !== undefined &&
        (writing || (options.checkReferences && waitsForCells(workbook, sheetIndex, cell.formula, position)));
      cells[address] = pending ? shownAsText({ ...cell, formula: cell.formula! }) : cell;
      held ||= pending;
    }
    return { ...sheet, cells };
  });
  return held ? { ...workbook, sheets } : workbook;
}
