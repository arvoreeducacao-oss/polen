import type { ArtifactActivity } from "@polen/shared";
import {
  ModelCellInput,
  SheetName,
  SpreadsheetModelInput,
  SpreadsheetOp,
  applySpreadsheetOps,
  cellAddress,
  findSheet,
  parseRange,
  workbookFromModelInput,
  type Workbook,
} from "@polen/shared/spreadsheet";
import type { LiveDraft } from "../kind-module.ts";
import { holdPendingFormulas } from "./pending-formulas.ts";

type Row = unknown[];
type DraftSheet = { name: string; rows: Row[]; extras: Record<string, unknown> };

const fillingSheet: ArtifactActivity = { code: "filling_sheet", current: null, total: null };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function leadingCells(row: unknown): Row | null {
  if (!Array.isArray(row)) return null;
  const cells: Row = [];
  for (const cell of row) {
    if (!ModelCellInput.safeParse(cell).success) break;
    cells.push(cell);
  }
  return cells;
}

function arrivedRows(rows: unknown): Row[] {
  if (!Array.isArray(rows)) return [];
  const kept: Row[] = [];
  for (const row of rows) {
    const cells = leadingCells(row);
    if (!cells) break;
    kept.push(cells);
  }
  return kept;
}

function draftSheets(content: unknown): DraftSheet[] {
  const sheets = asRecord(content)?.sheets;
  if (!Array.isArray(sheets)) return [];
  const seen = new Set<string>();
  const drafts: DraftSheet[] = [];
  for (const sheet of sheets) {
    const record = asRecord(sheet);
    const name = SheetName.safeParse(record?.name);
    if (!record || !name.success || seen.has(name.data.toLowerCase())) break;
    seen.add(name.data.toLowerCase());
    const extras = Object.fromEntries(Object.entries(record).filter(([key]) => key !== "name" && key !== "rows"));
    drafts.push({ name: name.data, rows: arrivedRows(record.rows), extras });
  }
  return drafts;
}

function buildWorkbook(drafts: DraftSheet[]): Workbook | null {
  const withExtras = SpreadsheetModelInput.safeParse({
    sheets: drafts.map((draft) => ({ name: draft.name, rows: draft.rows, ...draft.extras })),
  });
  const input = withExtras.success
    ? withExtras.data
    : { sheets: drafts.map((draft) => ({ name: draft.name, rows: draft.rows })) };
  const built = workbookFromModelInput(input);
  return built.ok ? built.workbook : null;
}

function sheetIndexOf(workbook: Workbook, sheetName: string): number {
  const sheet = findSheet(workbook, sheetName);
  return sheet ? workbook.sheets.indexOf(sheet) : -1;
}

function focusOn(workbook: Workbook, sheetName: string, row: number, column: number): string | null {
  const sheet = findSheet(workbook, sheetName);
  return sheet ? `${sheet.id}!${cellAddress({ row, column })}` : null;
}

export function previewSpreadsheetCreate(content: unknown): LiveDraft<Workbook> | null {
  const drafts = draftSheets(content);
  if (drafts.length === 0) return null;
  const workbook = buildWorkbook(drafts);
  if (!workbook) return null;
  const filled = [...drafts].reverse().find((draft) => draft.rows.some((row) => row.length > 0));
  if (!filled) return { content: workbook, focus: null, activity: fillingSheet };
  const lastRow = filled.rows.length - 1;
  const lastColumn = Math.max(0, (filled.rows[lastRow]?.length ?? 1) - 1);
  const position = { sheetIndex: sheetIndexOf(workbook, filled.name), row: lastRow, column: lastColumn };
  return {
    content: holdPendingFormulas(workbook, position, { checkReferences: true }),
    focus: focusOn(workbook, filled.name, lastRow, lastColumn),
    activity: { code: "filling_row", current: lastRow + 1, total: null },
  };
}

type ArrivedOp = { op: SpreadsheetOp; totalRows: number | null };

function anchored(op: SpreadsheetOp): ArrivedOp {
  if (op.op !== "set_range") return { op, totalRows: null };
  const range = parseRange(op.range);
  if (!range) return { op, totalRows: null };
  const totalRows = range.end.row - range.start.row + 1;
  return { op: { ...op, range: cellAddress(range.start) }, totalRows: totalRows > 1 ? totalRows : null };
}

function arrivedOps(operations: unknown[]): ArrivedOp[] {
  const ops: ArrivedOp[] = [];
  for (const operation of operations) {
    const parsed = SpreadsheetOp.safeParse(operation);
    if (!parsed.success) break;
    ops.push(anchored(parsed.data));
  }
  return ops;
}

export function previewSpreadsheetEdit(current: Workbook, operations: unknown[]): LiveDraft<Workbook> | null {
  let ops = arrivedOps(operations);
  while (ops.length > 0) {
    const applied = applySpreadsheetOps(
      current,
      ops.map((entry) => entry.op),
    );
    if (applied.ok) {
      const lastWrite = applied.written.at(-1);
      const range = lastWrite ? parseRange(lastWrite.range) : null;
      const lastOp = ops.at(-1);
      if (!lastWrite || !range) return { content: applied.workbook, focus: null, activity: fillingSheet };
      const activity: ArtifactActivity =
        lastOp?.op.op === "set_range"
          ? { code: "filling_row", current: range.end.row - range.start.row + 1, total: lastOp.totalRows }
          : fillingSheet;
      const position = {
        sheetIndex: sheetIndexOf(applied.workbook, lastWrite.sheet),
        row: range.end.row,
        column: range.end.column,
      };
      return {
        content: holdPendingFormulas(applied.workbook, position, { checkReferences: false }),
        focus: focusOn(applied.workbook, lastWrite.sheet, range.end.row, range.end.column),
        activity,
      };
    }
    ops = ops.slice(0, -1);
  }
  return null;
}
