import {
  cellAddress,
  columnIndex,
  columnLetters,
  parseCell,
  parseRange,
  rangeAddress,
  rangeContains,
  splitSheetQualifiedRange,
  type CellRange,
} from "./address.ts";
import { findSheet, usedRange, type Cell, type CellScalar, type Sheet, type Workbook } from "./workbook.ts";

export const defaultViewCellLimit = 3_000;
const maxShownTextLength = 300;

export type ModelViewOptions = {
  sheet?: string;
  range?: string;
  cellLimit?: number;
  charLimit?: number;
  remainingRowsHint?: (rows: number, range: string) => string;
};

function defaultRemainingRowsHint(rows: number, range: string): string {
  return `… ${rows} more rows with content in ${range}. Read them by passing that range.`;
}

export type ModelViewResult = { ok: true; text: string } | { ok: false; message: string };

function scalarText(value: CellScalar): string {
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") return String(value);
  const flat = value.replaceAll("\\", "\\\\").replaceAll("|", "\\|").replaceAll("\r", "").replaceAll("\n", "\\n");
  return flat.length > maxShownTextLength ? `${flat.slice(0, maxShownTextLength)}…` : flat;
}

export function cellModelText(cell: Cell | undefined): string {
  if (!cell) return "";
  if (cell.formula !== undefined) {
    const formula = cell.formula.replaceAll("|", "\\|");
    return cell.value === undefined ? `${formula} → ?` : `${formula} → ${scalarText(cell.value)}`;
  }
  if (cell.value === undefined) return "";
  if (typeof cell.value === "string" && cell.value.startsWith("=")) return `'${scalarText(cell.value)}`;
  return scalarText(cell.value);
}

function hiddenLines(lines: number[], name: (line: number) => string): string {
  const runs: { first: number; last: number }[] = [];
  for (const line of [...lines].sort((a, b) => a - b)) {
    const last = runs.at(-1);
    if (last && last.last === line - 1) last.last = line;
    else runs.push({ first: line, last: line });
  }
  return runs
    .map((run) => (run.first === run.last ? name(run.first) : `${name(run.first)}:${name(run.last)}`))
    .join(", ");
}

function sheetHeader(sheet: Sheet, index: number, total: number, shown: CellRange | null): string {
  const used = usedRange(sheet);
  const details = [`sheet ${index + 1} of ${total}`, used ? `used range ${rangeAddress(used)}` : "empty"];
  if (shown && used && rangeAddress(shown) !== rangeAddress(used)) details.push(`showing ${rangeAddress(shown)}`);
  if (sheet.frozen) details.push(`frozen ${sheet.frozen.rows} rows and ${sheet.frozen.columns} columns`);
  if (sheet.merges?.length) details.push(`merged ${sheet.merges.join(", ")}`);
  const hiddenRows = Object.entries(sheet.rows ?? {})
    .filter(([, settings]) => settings.hidden)
    .map(([key]) => Number(key) - 1);
  const hiddenColumns = Object.entries(sheet.columns ?? {})
    .filter(([, settings]) => settings.hidden)
    .map(([key]) => columnIndex(key))
    .filter((column): column is number => column !== null);
  if (hiddenRows.length > 0) details.push(`hidden rows ${hiddenLines(hiddenRows, (row) => String(row + 1))}`);
  if (hiddenColumns.length > 0) details.push(`hidden columns ${hiddenLines(hiddenColumns, columnLetters)}`);
  return `## Sheet "${sheet.name}" (${details.join(", ")})`;
}

function rowsWithContent(sheet: Sheet, range: CellRange): number[] {
  const rows = new Set<number>();
  for (const [address, cell] of Object.entries(sheet.cells)) {
    if (cell.value === undefined && cell.formula === undefined) continue;
    const position = parseCell(address);
    if (!position) continue;
    if (rangeContains(range, position)) rows.add(position.row);
  }
  return [...rows].sort((a, b) => a - b);
}

function sheetGrid(
  sheet: Sheet,
  range: CellRange,
  limits: { cells: number; chars: number },
  remainingRowsHint: (rows: number, range: string) => string,
): { lines: string[]; shownCells: number; shownChars: number } {
  const columns: number[] = [];
  for (let column = range.start.column; column <= range.end.column; column += 1) columns.push(column);
  const lines = [`| | ${columns.map(columnLetters).join(" | ")} |`];
  const rows = rowsWithContent(sheet, range);
  let shownCells = 0;
  let shownChars = lines[0]!.length + 1;
  const leaveOut = (index: number) => {
    const remaining = rows.slice(index);
    const rest: CellRange = {
      start: { row: remaining[0]!, column: range.start.column },
      end: { row: remaining[remaining.length - 1]!, column: range.end.column },
    };
    lines.push(remainingRowsHint(remaining.length, rangeAddress(rest)));
  };
  for (const [index, row] of rows.entries()) {
    if (shownCells + columns.length > limits.cells && shownCells > 0) {
      leaveOut(index);
      break;
    }
    const cells = columns.map((column) => cellModelText(sheet.cells[cellAddress({ row, column })]));
    const line = `| ${row + 1} | ${cells.join(" | ")} |`;
    if (shownChars + line.length + 1 > limits.chars) {
      if (shownCells > 0) {
        leaveOut(index);
        break;
      }
      const room = Math.max(0, limits.chars - shownChars - 2);
      lines.push(`${line.slice(0, room)}…`);
      shownCells += columns.length;
      shownChars += room + 2;
      if (index + 1 < rows.length) leaveOut(index + 1);
      break;
    }
    lines.push(line);
    shownCells += columns.length;
    shownChars += line.length + 1;
  }
  return { lines, shownCells, shownChars };
}

export function workbookModelView(workbook: Workbook, options: ModelViewOptions = {}): ModelViewResult {
  const cellLimit = options.cellLimit ?? defaultViewCellLimit;
  const qualified = options.range ? splitSheetQualifiedRange(options.range) : null;
  const sheetName = qualified?.sheet ?? options.sheet;
  const requestedRange = qualified ? parseRange(qualified.range) : null;
  if (qualified && !requestedRange)
    return { ok: false, message: `"${options.range}" is not an A1 range such as B3:E8.` };
  const targets = sheetName !== undefined ? [findSheet(workbook, sheetName)] : workbook.sheets;
  if (targets[0] === null) {
    const names = workbook.sheets.map((sheet) => `"${sheet.name}"`).join(", ");
    return { ok: false, message: `There is no sheet "${sheetName}". The sheets are ${names}.` };
  }
  const sections: string[] = [];
  let budget = cellLimit;
  let charBudget = options.charLimit ?? Number.POSITIVE_INFINITY;
  for (const sheet of targets as Sheet[]) {
    const index = workbook.sheets.indexOf(sheet);
    const range = requestedRange ?? usedRange(sheet);
    sections.push(sheetHeader(sheet, index, workbook.sheets.length, range));
    if (!range) continue;
    if (budget <= 0 || charBudget <= 0) {
      sections.push(`Not shown. Read it with sheet "${sheet.name}".`);
      continue;
    }
    const grid = sheetGrid(
      sheet,
      range,
      { cells: budget, chars: charBudget },
      options.remainingRowsHint ?? defaultRemainingRowsHint,
    );
    budget -= grid.shownCells;
    charBudget -= grid.shownChars;
    sections.push(grid.lines.length > 1 ? grid.lines.join("\n") : "No values in this range.");
  }
  const legend =
    "Cells are separated by |. A formula shows as =FORMULA → value; → ? means not computed yet. Empty rows are left out.";
  return { ok: true, text: [legend, ...sections].join("\n\n") };
}
