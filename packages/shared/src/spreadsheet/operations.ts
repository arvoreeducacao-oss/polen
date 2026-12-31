import { z } from "zod";
import {
  cellAddress,
  maxSheetColumns,
  maxSheetRows,
  parseCell,
  parseColumnSpan,
  parseRange,
  parseRowSpan,
  rangeAddress,
  rangeArea,
  rangeColumns,
  rangeContains,
  rangeRows,
  rangesOverlap,
  splitSheetQualifiedRange,
  columnIndex,
  columnLetters,
  type CellRange,
} from "./address.ts";
import { blockedFunctionIn, isFormulaText, renameSheetInFormula, sheetReference } from "./formulas.ts";
import {
  offsetReference,
  offsetRelativeReferences,
  referenceInside,
  rewriteFormulaReferences,
  type FormulaCache,
  type LineAxis,
  type LineChange,
} from "./references.ts";
import { StructureError, moveSheetLines } from "./structure.ts";
import {
  BorderLineStyle,
  CellBorders,
  CellStyle,
  HexColor,
  HorizontalAlignment,
  SheetName,
  Workbook,
  defaultBorderColor,
  findSheet,
  maxCellTextLength,
  maxNumberFormatLength,
  maxSheetNameLength,
  maxWorkbookSheets,
  nextSheetId,
  type BorderLine,
  type Cell,
  type Sheet,
} from "./workbook.ts";
import { brand } from "../brand.ts";

export const maxOpsPerCall = 100;
export const maxCellsPerWrite = 20_000;
export const maxCellsPerFormat = 20_000;
export const maxInsertedRows = 1_000;
export const maxInsertedColumns = 200;
export const maxRowsPerOp = 5_000;
export const maxColumnsPerOp = 1_000;

export const ModelCellInput = z.union([z.string().max(maxCellTextLength), z.number(), z.boolean(), z.null()]);
export type ModelCellInput = z.infer<typeof ModelCellInput>;

const SheetReference = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .describe("The sheet's name. Leave it out to use the first sheet.");

const RowSpan = z.string().trim().min(1).max(20).describe("A row such as 5, or a span such as 5:8.");

const ColumnSpan = z.string().trim().min(1).max(10).describe("A column such as C, or a span such as C:E.");

const RangeReference = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .describe("An A1 range such as B3:E8, or only the top-left cell such as B3.");

export const StylePatch = z
  .object({
    bold: z.boolean().nullable().optional(),
    italic: z.boolean().nullable().optional(),
    underline: z.boolean().nullable().optional(),
    strikethrough: z.boolean().nullable().optional(),
    color: HexColor.nullable().optional().describe("Text color, such as #1D6F42."),
    fill: HexColor.nullable().optional().describe("Background color, such as #EDF4EF."),
    align: HorizontalAlignment.nullable().optional(),
    wrap: z.boolean().nullable().optional(),
    numberFormat: z
      .string()
      .min(1)
      .max(maxNumberFormatLength)
      .nullable()
      .optional()
      .describe("An Excel number format, such as #,##0 or 0.0% or $#,##0.00 or yyyy-mm-dd."),
    borders: CellBorders.nullable()
      .optional()
      .describe(
        'Lines on the sides of every cell, such as { bottom: { style: "thin", color: "#16191A" } }. Sides left out are removed. For a box around a range or lines only between cells, use set_borders.',
      ),
  })
  .strict()
  .describe("Fields to set. null removes a field. Fields left out stay as they are.");
export type StylePatch = z.infer<typeof StylePatch>;

const SetRangeOp = z.object({
  op: z.literal("set_range"),
  sheet: SheetReference.optional(),
  range: RangeReference,
  values: z
    .array(z.array(ModelCellInput).max(500))
    .min(1)
    .max(5_000)
    .describe(
      "Rows of cells. A text that starts with = is a formula, such as =SUM(B3:B8). Start with ' to keep a text that begins with =. Send numbers as numbers. null empties the cell.",
    ),
});

const ClearRangeOp = z.object({
  op: z.literal("clear_range"),
  sheet: SheetReference.optional(),
  range: RangeReference,
  what: z.enum(["contents", "formats", "all"]).default("contents"),
});

const FormatRangeOp = z.object({
  op: z.literal("format_range"),
  sheet: SheetReference.optional(),
  range: RangeReference,
  style: StylePatch,
});

const MergeRangeOp = z.object({
  op: z.literal("merge_range"),
  sheet: SheetReference.optional(),
  range: RangeReference,
});

const UnmergeRangeOp = z.object({
  op: z.literal("unmerge_range"),
  sheet: SheetReference.optional(),
  range: RangeReference,
});

const ResizeColumnsOp = z.object({
  op: z.literal("resize_columns"),
  sheet: SheetReference.optional(),
  columns: z.string().trim().min(1).max(10).describe("A column such as C, or a span such as A:D."),
  width: z.number().int().min(20).max(1_000).describe("Width in pixels. 100 fits about 12 characters."),
});

const FreezePanesOp = z.object({
  op: z.literal("freeze_panes"),
  sheet: SheetReference.optional(),
  rows: z.number().int().min(0).max(1_000).describe("Rows kept in view at the top. 0 unfreezes."),
  columns: z.number().int().min(0).max(200).describe("Columns kept in view on the left. 0 unfreezes."),
});

const AddSheetOp = z.object({
  op: z.literal("add_sheet"),
  name: SheetName,
  position: z.number().int().min(0).max(maxWorkbookSheets).optional().describe("0 is first. Leave it out to add last."),
});

const RenameSheetOp = z.object({
  op: z.literal("rename_sheet"),
  sheet: SheetReference,
  name: SheetName,
});

const DeleteSheetOp = z.object({
  op: z.literal("delete_sheet"),
  sheet: SheetReference,
});

const InsertRowsOp = z.object({
  op: z.literal("insert_rows"),
  sheet: SheetReference.optional(),
  before: z
    .number()
    .int()
    .min(1)
    .max(maxSheetRows)
    .describe("The row the new rows go above, such as 5. To add rows below row 5, use 6."),
  count: z.number().int().min(1).max(maxInsertedRows).default(1),
});

const InsertColumnsOp = z.object({
  op: z.literal("insert_columns"),
  sheet: SheetReference.optional(),
  before: z
    .string()
    .trim()
    .min(1)
    .max(3)
    .describe("The column the new columns go left of, such as C. To add columns right of C, use D."),
  count: z.number().int().min(1).max(maxInsertedColumns).default(1),
});

const DeleteRowsOp = z.object({
  op: z.literal("delete_rows"),
  sheet: SheetReference.optional(),
  rows: RowSpan,
});

const DeleteColumnsOp = z.object({
  op: z.literal("delete_columns"),
  sheet: SheetReference.optional(),
  columns: ColumnSpan,
});

const ResizeRowsOp = z.object({
  op: z.literal("resize_rows"),
  sheet: SheetReference.optional(),
  rows: RowSpan,
  height: z.number().int().min(10).max(1_000).describe("Height in pixels. A row with one line of text is about 24."),
});

const HideRowsOp = z.object({ op: z.literal("hide_rows"), sheet: SheetReference.optional(), rows: RowSpan });
const ShowRowsOp = z.object({ op: z.literal("show_rows"), sheet: SheetReference.optional(), rows: RowSpan });
const HideColumnsOp = z.object({
  op: z.literal("hide_columns"),
  sheet: SheetReference.optional(),
  columns: ColumnSpan,
});
const ShowColumnsOp = z.object({
  op: z.literal("show_columns"),
  sheet: SheetReference.optional(),
  columns: ColumnSpan,
});

export const BorderEdges = z.enum([
  "all",
  "outside",
  "inside",
  "horizontal",
  "vertical",
  "top",
  "bottom",
  "left",
  "right",
  "none",
]);
export type BorderEdges = z.infer<typeof BorderEdges>;

const SetBordersOp = z.object({
  op: z.literal("set_borders"),
  sheet: SheetReference.optional(),
  range: RangeReference,
  edges: BorderEdges.default("all").describe(
    "all draws every line; outside a box around the range; inside the lines between cells; horizontal and vertical only the inside lines of that direction; top, bottom, left and right one side of the range; none removes the lines of the range and its outline.",
  ),
  style: BorderLineStyle.default("thin"),
  color: HexColor.default(defaultBorderColor),
});

const CopyRangeOp = z.object({
  op: z.literal("copy_range"),
  sheet: SheetReference.optional(),
  from: RangeReference.describe("The range to copy, such as A2:D2, optionally with its sheet, such as 'Q3'!A2:D2."),
  to: RangeReference.describe(
    "The top-left cell where the copy goes, such as A3, optionally with its sheet. Leave out the sheet to stay on the sheet of from.",
  ),
  paste: z
    .enum(["all", "values", "formats"])
    .default("all")
    .describe(
      "all pastes values, formulas and formatting, moving relative references in formulas the way a paste does; values pastes only the values the cells show; formats pastes only the formatting.",
    ),
});

const MoveRangeOp = z.object({
  op: z.literal("move_range"),
  sheet: SheetReference.optional(),
  from: RangeReference.describe("The range to move, such as A2:D9."),
  to: RangeReference.describe("The top-left cell where it goes, such as F2, optionally with its sheet."),
});

const DuplicateSheetOp = z.object({
  op: z.literal("duplicate_sheet"),
  sheet: SheetReference,
  name: SheetName.optional().describe('Leave it out to name the copy like the editor does, such as "Budget (Copy)".'),
  position: z
    .number()
    .int()
    .min(0)
    .max(maxWorkbookSheets)
    .optional()
    .describe("0 is first. Leave it out to put the copy right after the sheet."),
});

const MoveSheetOp = z.object({
  op: z.literal("move_sheet"),
  sheet: SheetReference,
  position: z.number().int().min(0).max(maxWorkbookSheets).describe("0 is first."),
});

export const SpreadsheetOp = z.discriminatedUnion("op", [
  SetRangeOp,
  ClearRangeOp,
  FormatRangeOp,
  MergeRangeOp,
  UnmergeRangeOp,
  ResizeColumnsOp,
  FreezePanesOp,
  AddSheetOp,
  RenameSheetOp,
  DeleteSheetOp,
  InsertRowsOp,
  InsertColumnsOp,
  DeleteRowsOp,
  DeleteColumnsOp,
  ResizeRowsOp,
  HideRowsOp,
  ShowRowsOp,
  HideColumnsOp,
  ShowColumnsOp,
  SetBordersOp,
  CopyRangeOp,
  MoveRangeOp,
  DuplicateSheetOp,
  MoveSheetOp,
]);
export type SpreadsheetOp = z.infer<typeof SpreadsheetOp>;

export const SpreadsheetOps = z.array(SpreadsheetOp).min(1).max(maxOpsPerCall);

export type WrittenRange = { sheet: string; range: string };

export type ApplyOpsResult =
  { ok: true; workbook: Workbook; written: WrittenRange[]; notes: string[] } | { ok: false; message: string };

type OpOutcome = { written?: WrittenRange; note?: string };

const maxListedCells = 10;

class OpError extends Error {}

function fail(message: string): never {
  throw new OpError(message);
}

function resolveSheet(workbook: Workbook, sheet: string | undefined): Sheet {
  const found = findSheet(workbook, sheet);
  if (found) return found;
  const names = workbook.sheets.map((each) => `"${each.name}"`).join(", ");
  return fail(`There is no sheet "${sheet}". The sheets are ${names}.`);
}

function resolveTarget(
  workbook: Workbook,
  sheetName: string | undefined,
  rangeText: string,
): { sheet: Sheet; range: CellRange; anchorOnly: boolean } {
  const qualified = splitSheetQualifiedRange(rangeText);
  if (
    qualified.sheet !== null &&
    sheetName !== undefined &&
    qualified.sheet.toLowerCase() !== sheetName.toLowerCase()
  ) {
    fail(`The range names sheet "${qualified.sheet}" but the op names sheet "${sheetName}".`);
  }
  const sheet = resolveSheet(workbook, qualified.sheet ?? sheetName);
  const range = parseRange(qualified.range);
  if (!range) fail(`"${rangeText}" is not an A1 range such as B3:E8.`);
  return { sheet, range, anchorOnly: !qualified.range.includes(":") };
}

function cellFromInput(input: ModelCellInput, existing: Cell | undefined): Cell | null {
  const style = existing?.style;
  if (input === null) return style ? { style } : null;
  if (typeof input === "string" && isFormulaText(input)) {
    const blocked = blockedFunctionIn(input);
    if (blocked) fail(`${blocked} is not available in ${brand.name} spreadsheets.`);
    return style ? { formula: input, style } : { formula: input };
  }
  const value = typeof input === "string" && input.startsWith("'") ? input.slice(1) : input;
  return style ? { value, style } : { value };
}

function writeCell(sheet: Sheet, address: string, cell: Cell | null) {
  if (cell === null) delete sheet.cells[address];
  else sheet.cells[address] = cell;
}

function setRange(workbook: Workbook, op: z.infer<typeof SetRangeOp>): WrittenRange {
  const { sheet, range, anchorOnly } = resolveTarget(workbook, op.sheet, op.range);
  const width = Math.max(...op.values.map((row) => row.length));
  if (width === 0) fail("values has no cells.");
  if (!anchorOnly) {
    const expectedRows = rangeRows(range);
    const expectedColumns = rangeColumns(range);
    const ragged = op.values.some((row) => row.length !== expectedColumns);
    if (op.values.length !== expectedRows || ragged) {
      fail(
        `${rangeAddress(range)} is ${expectedRows} rows by ${expectedColumns} columns, so values needs ${expectedRows} rows of ${expectedColumns} cells. Or send only the top-left cell as range.`,
      );
    }
  }
  const written: CellRange = {
    start: range.start,
    end: { row: range.start.row + op.values.length - 1, column: range.start.column + width - 1 },
  };
  if (!parseCell(cellAddress(written.end))) fail("values goes past the last row or column of the sheet.");
  if (rangeArea(written) > maxCellsPerWrite) fail(`Write at most ${maxCellsPerWrite} cells per op.`);
  for (const [rowOffset, row] of op.values.entries()) {
    for (const [columnOffset, input] of row.entries()) {
      const address = cellAddress({ row: range.start.row + rowOffset, column: range.start.column + columnOffset });
      writeCell(sheet, address, cellFromInput(input, sheet.cells[address]));
    }
  }
  return { sheet: sheet.name, range: rangeAddress(written) };
}

function cellsInRange(sheet: Sheet, range: CellRange): string[] {
  if (rangeArea(range) <= maxCellsPerWrite) {
    const found: string[] = [];
    for (let row = range.start.row; row <= range.end.row; row += 1) {
      for (let column = range.start.column; column <= range.end.column; column += 1) {
        const address = cellAddress({ row, column });
        if (Object.hasOwn(sheet.cells, address)) found.push(address);
      }
    }
    return found;
  }
  return Object.keys(sheet.cells).filter((address) => {
    const position = parseCell(address);
    return position !== null && rangeContains(range, position);
  });
}

function clearRange(workbook: Workbook, op: z.infer<typeof ClearRangeOp>) {
  const { sheet, range } = resolveTarget(workbook, op.sheet, op.range);
  for (const address of cellsInRange(sheet, range)) {
    const cell = sheet.cells[address]!;
    if (op.what === "all") {
      delete sheet.cells[address];
      continue;
    }
    const next: Cell =
      op.what === "contents"
        ? cell.style
          ? { style: cell.style }
          : {}
        : {
            ...(cell.value !== undefined ? { value: cell.value } : {}),
            ...(cell.formula !== undefined ? { formula: cell.formula } : {}),
          };
    writeCell(sheet, address, Object.keys(next).length === 0 ? null : next);
  }
}

export function patchStyle(style: CellStyle | undefined, patch: StylePatch): CellStyle | undefined {
  const next: Record<string, unknown> = { ...style };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return Object.keys(next).length === 0 ? undefined : CellStyle.parse(next);
}

function formatRange(workbook: Workbook, op: z.infer<typeof FormatRangeOp>) {
  const { sheet, range } = resolveTarget(workbook, op.sheet, op.range);
  if (rangeArea(range) > maxCellsPerFormat) fail(`Format at most ${maxCellsPerFormat} cells per op.`);
  for (let row = range.start.row; row <= range.end.row; row += 1) {
    for (let column = range.start.column; column <= range.end.column; column += 1) {
      const address = cellAddress({ row, column });
      const cell: Cell = sheet.cells[address] ?? {};
      const style = patchStyle(cell.style, op.style);
      const { style: _previous, ...contents } = cell;
      const next: Cell = style ? { ...contents, style } : contents;
      writeCell(sheet, address, Object.keys(next).length === 0 ? null : next);
    }
  }
}

function mergeRange(workbook: Workbook, op: z.infer<typeof MergeRangeOp>) {
  const { sheet, range } = resolveTarget(workbook, op.sheet, op.range);
  if (rangeArea(range) < 2) fail("A merge needs at least two cells.");
  const merges = sheet.merges ?? [];
  const clash = merges.find((text) => {
    const other = parseRange(text);
    return other !== null && rangesOverlap(other, range);
  });
  if (clash) fail(`${rangeAddress(range)} overlaps the merged range ${clash}. Unmerge it first.`);
  sheet.merges = [...merges, rangeAddress(range)];
}

function unmergeRange(workbook: Workbook, op: z.infer<typeof UnmergeRangeOp>) {
  const { sheet, range } = resolveTarget(workbook, op.sheet, op.range);
  const kept = (sheet.merges ?? []).filter((text) => {
    const other = parseRange(text);
    return other !== null && !rangesOverlap(other, range);
  });
  if (kept.length === 0) delete sheet.merges;
  else sheet.merges = kept;
}

function resizeColumns(workbook: Workbook, op: z.infer<typeof ResizeColumnsOp>) {
  const sheet = resolveSheet(workbook, op.sheet);
  const span = parseColumnSpan(op.columns);
  if (!span) fail(`"${op.columns}" is not a column such as C or a span such as A:D.`);
  if (span.last - span.first >= 200) fail("Resize at most 200 columns per op.");
  const columns = { ...sheet.columns };
  for (let index = span.first; index <= span.last; index += 1) {
    const letters = columnLetters(index);
    columns[letters] = { ...columns[letters], width: op.width };
  }
  sheet.columns = columns;
}

function freezePanes(workbook: Workbook, op: z.infer<typeof FreezePanesOp>) {
  const sheet = resolveSheet(workbook, op.sheet);
  if (op.rows === 0 && op.columns === 0) delete sheet.frozen;
  else sheet.frozen = { rows: op.rows, columns: op.columns };
}

function assertFreeName(workbook: Workbook, name: string, except?: Sheet) {
  const clash = workbook.sheets.find((sheet) => sheet !== except && sheet.name.toLowerCase() === name.toLowerCase());
  if (clash) fail(`There is already a sheet named "${clash.name}".`);
}

function addSheet(workbook: Workbook, op: z.infer<typeof AddSheetOp>) {
  if (workbook.sheets.length >= maxWorkbookSheets) fail(`A workbook has at most ${maxWorkbookSheets} sheets.`);
  assertFreeName(workbook, op.name);
  const sheet: Sheet = { id: nextSheetId(workbook), name: op.name, cells: {} };
  const position = Math.min(op.position ?? workbook.sheets.length, workbook.sheets.length);
  workbook.sheets.splice(position, 0, sheet);
}

function renameSheet(workbook: Workbook, op: z.infer<typeof RenameSheetOp>) {
  const sheet = resolveSheet(workbook, op.sheet);
  assertFreeName(workbook, op.name, sheet);
  const previous = sheet.name;
  sheet.name = op.name;
  for (const each of workbook.sheets) {
    for (const cell of Object.values(each.cells)) {
      if (cell.formula) cell.formula = renameSheetInFormula(cell.formula, previous, op.name);
    }
  }
}

function deleteSheet(workbook: Workbook, op: z.infer<typeof DeleteSheetOp>) {
  const sheet = resolveSheet(workbook, op.sheet);
  if (workbook.sheets.length === 1) fail("A workbook keeps at least one sheet.");
  workbook.sheets = workbook.sheets.filter((each) => each !== sheet);
}

function lineSpanText(axis: LineAxis, first: number, last: number): string {
  const name = axis === "rows" ? (line: number) => String(line + 1) : columnLetters;
  return first === last ? name(first) : `${name(first)}:${name(last)}`;
}

function sheetLabel(workbook: Workbook, sheet: Sheet): string {
  return workbook.sheets.length > 1 ? ` of "${sheet.name}"` : "";
}

function lostNote(lost: string[]): string {
  if (lost.length === 0) return "";
  const shown = lost.slice(0, maxListedCells).join(", ");
  const more = lost.length > maxListedCells ? ` and ${lost.length - maxListedCells} more` : "";
  return ` Formulas that pointed only at deleted cells now show #REF!: ${shown}${more}.`;
}

function moveLines(workbook: Workbook, sheet: Sheet, change: LineChange, formulas: FormulaCache): string[] {
  try {
    return moveSheetLines(workbook, sheet, change, { maxCopiedStyles: maxCellsPerFormat, formulas }).lostReferences;
  } catch (error) {
    if (error instanceof StructureError) fail(error.message);
    throw error;
  }
}

function readRows(text: string): { first: number; last: number } {
  const span = parseRowSpan(text);
  if (!span) fail(`"${text}" is not a row such as 5 or a span such as 5:8.`);
  return span;
}

function readColumns(text: string): { first: number; last: number } {
  const span = parseColumnSpan(text);
  if (!span) fail(`"${text}" is not a column such as C or a span such as C:E.`);
  return span;
}

const lineOps = new Set<SpreadsheetOp["op"]>(["insert_rows", "insert_columns", "delete_rows", "delete_columns"]);

export function changesLines(op: SpreadsheetOp): boolean {
  return lineOps.has(op.op);
}

export type SpreadsheetLineChange = {
  sheetId: string;
  axis: LineAxis;
  type: "insert" | "delete";
  start: number;
  count: number;
};

function lineChangeOf(workbook: Workbook, op: SpreadsheetOp): { sheet: Sheet; change: LineChange } | null {
  switch (op.op) {
    case "insert_rows":
      return {
        sheet: resolveSheet(workbook, op.sheet),
        change: { type: "insert", axis: "rows", at: op.before - 1, count: op.count },
      };
    case "insert_columns": {
      const at = columnIndex(op.before);
      if (at === null) fail(`"${op.before}" is not a column such as C.`);
      return {
        sheet: resolveSheet(workbook, op.sheet),
        change: { type: "insert", axis: "columns", at, count: op.count },
      };
    }
    case "delete_rows":
      return {
        sheet: resolveSheet(workbook, op.sheet),
        change: { type: "delete", axis: "rows", ...readRows(op.rows) },
      };
    case "delete_columns":
      return {
        sheet: resolveSheet(workbook, op.sheet),
        change: { type: "delete", axis: "columns", ...readColumns(op.columns) },
      };
    default:
      return null;
  }
}

export function spreadsheetLineChange(workbook: Workbook, op: SpreadsheetOp): SpreadsheetLineChange | null {
  try {
    const found = lineChangeOf(workbook, op);
    if (!found) return null;
    const { sheet, change } = found;
    return change.type === "insert"
      ? { sheetId: sheet.id, axis: change.axis, type: "insert", start: change.at, count: change.count }
      : {
          sheetId: sheet.id,
          axis: change.axis,
          type: "delete",
          start: change.first,
          count: change.last - change.first + 1,
        };
  } catch (error) {
    if (error instanceof OpError) return null;
    throw error;
  }
}

function changeLines(workbook: Workbook, op: SpreadsheetOp, formulas: FormulaCache): OpOutcome {
  const found = lineChangeOf(workbook, op);
  if (!found) return {};
  const { sheet, change } = found;
  const where = sheetLabel(workbook, sheet);
  const lost = moveLines(workbook, sheet, change, formulas);
  const singular = change.axis === "rows" ? "row" : "column";
  if (change.type === "insert") {
    const counted = change.count === 1 ? singular : `${singular}s`;
    const side = change.axis === "rows" ? "above row" : "left of column";
    const anchor = lineSpanText(change.axis, change.at, change.at);
    const moved = lineSpanText(change.axis, change.at + change.count, change.at + change.count);
    return {
      note: `Inserted ${change.count} ${counted} ${side} ${anchor}${where}; what was in ${singular} ${anchor} is now in ${singular} ${moved}.${lostNote(lost)}`,
    };
  }
  const direction = change.axis === "rows" ? "up" : "left";
  const removed = change.last - change.first + 1;
  return {
    note: `Deleted ${change.axis} ${lineSpanText(change.axis, change.first, change.last)}${where}; the ${change.axis} after them moved ${direction} by ${removed}.${lostNote(lost)}`,
  };
}

function resizeRows(workbook: Workbook, op: z.infer<typeof ResizeRowsOp>) {
  const sheet = resolveSheet(workbook, op.sheet);
  const span = readRows(op.rows);
  if (span.last - span.first >= maxRowsPerOp) fail(`Change at most ${maxRowsPerOp} rows per op.`);
  const rows = { ...sheet.rows };
  for (let line = span.first; line <= span.last; line += 1) {
    const key = String(line + 1);
    rows[key] = { ...rows[key], height: op.height };
  }
  sheet.rows = rows;
}

function setLinesHidden(
  workbook: Workbook,
  sheetName: string | undefined,
  axis: LineAxis,
  text: string,
  hidden: boolean,
) {
  const sheet = resolveSheet(workbook, sheetName);
  const span = axis === "rows" ? readRows(text) : readColumns(text);
  const keyOf = axis === "rows" ? (line: number) => String(line + 1) : columnLetters;
  const lineOf = axis === "rows" ? (key: string) => Number(key) - 1 : (key: string) => columnIndex(key) ?? -1;
  const current: Record<string, { hidden?: boolean; width?: number; height?: number }> =
    (axis === "rows" ? sheet.rows : sheet.columns) ?? {};
  const next = { ...current };
  if (hidden) {
    const most = axis === "rows" ? maxRowsPerOp : maxColumnsPerOp;
    if (span.last - span.first >= most) fail(`Hide at most ${most} ${axis} per op.`);
    for (let line = span.first; line <= span.last; line += 1)
      next[keyOf(line)] = { ...next[keyOf(line)], hidden: true };
  } else {
    for (const key of Object.keys(next)) {
      const line = lineOf(key);
      if (line < span.first || line > span.last) continue;
      const { hidden: _hidden, ...rest } = next[key]!;
      if (Object.keys(rest).length === 0) delete next[key];
      else next[key] = rest;
    }
  }
  const settings = Object.keys(next).length > 0 ? next : undefined;
  if (axis === "rows") {
    if (settings) sheet.rows = settings;
    else delete sheet.rows;
  } else if (settings) sheet.columns = settings;
  else delete sheet.columns;
}

type Side = keyof CellBorders;

const opposite: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };

function setSide(sheet: Sheet, address: string, side: Side, line: BorderLine | null) {
  const cell: Cell = sheet.cells[address] ?? {};
  const borders: CellBorders = { ...cell.style?.borders };
  if (line) borders[side] = { ...line };
  else if (!borders[side]) return;
  else delete borders[side];
  const style = patchStyle(cell.style, { borders: Object.keys(borders).length > 0 ? borders : null });
  const { style: _previous, ...contents } = cell;
  const next: Cell = style ? { ...contents, style } : contents;
  writeCell(sheet, address, Object.keys(next).length === 0 ? null : next);
}

function setBorders(workbook: Workbook, op: z.infer<typeof SetBordersOp>) {
  const { sheet, range } = resolveTarget(workbook, op.sheet, op.range);
  if (rangeArea(range) > maxCellsPerFormat) fail(`Set borders on at most ${maxCellsPerFormat} cells per op.`);
  const line: BorderLine | null = op.edges === "none" ? null : { style: op.style, color: op.color };
  const edges = op.edges;
  const outline = new Set<Side>(
    edges === "all" || edges === "outside" || edges === "none"
      ? ["top", "bottom", "left", "right"]
      : edges === "top" || edges === "bottom" || edges === "left" || edges === "right"
        ? [edges]
        : [],
  );
  const insideHorizontal = edges === "all" || edges === "inside" || edges === "horizontal" || edges === "none";
  const insideVertical = edges === "all" || edges === "inside" || edges === "vertical" || edges === "none";
  const at = (row: number, column: number) => cellAddress({ row, column });
  for (let row = range.start.row; row <= range.end.row; row += 1) {
    for (let column = range.start.column; column <= range.end.column; column += 1) {
      const address = at(row, column);
      if (insideHorizontal && row > range.start.row) setSide(sheet, address, "top", line);
      if (insideHorizontal && row < range.end.row) setSide(sheet, address, "bottom", line);
      if (insideVertical && column > range.start.column) setSide(sheet, address, "left", line);
      if (insideVertical && column < range.end.column) setSide(sheet, address, "right", line);
    }
  }
  const edgeCells: Record<Side, { inside: [number, number][]; outside: [number, number][] }> = {
    top: { inside: [], outside: [] },
    bottom: { inside: [], outside: [] },
    left: { inside: [], outside: [] },
    right: { inside: [], outside: [] },
  };
  for (let column = range.start.column; column <= range.end.column; column += 1) {
    edgeCells.top.inside.push([range.start.row, column]);
    if (range.start.row > 0) edgeCells.top.outside.push([range.start.row - 1, column]);
    edgeCells.bottom.inside.push([range.end.row, column]);
    if (range.end.row + 1 < maxSheetRows) edgeCells.bottom.outside.push([range.end.row + 1, column]);
  }
  for (let row = range.start.row; row <= range.end.row; row += 1) {
    edgeCells.left.inside.push([row, range.start.column]);
    if (range.start.column > 0) edgeCells.left.outside.push([row, range.start.column - 1]);
    edgeCells.right.inside.push([row, range.end.column]);
    if (range.end.column + 1 < maxSheetColumns) edgeCells.right.outside.push([row, range.end.column + 1]);
  }
  for (const side of outline) {
    for (const [row, column] of edgeCells[side].outside) setSide(sheet, at(row, column), opposite[side], null);
    for (const [row, column] of edgeCells[side].inside) setSide(sheet, at(row, column), side, line);
  }
}

function resolveDestination(workbook: Workbook, source: Sheet, text: string): { sheet: Sheet; anchor: CellRange } {
  const qualified = splitSheetQualifiedRange(text);
  const sheet = qualified.sheet === null ? source : resolveSheet(workbook, qualified.sheet);
  const range = parseRange(qualified.range);
  if (!range) fail(`"${text}" is not a cell such as B3.`);
  return { sheet, anchor: range };
}

function placedRange(from: CellRange, anchor: CellRange): CellRange {
  const end = {
    row: anchor.start.row + rangeRows(from) - 1,
    column: anchor.start.column + rangeColumns(from) - 1,
  };
  if (end.row >= maxSheetRows || end.column >= maxSheetColumns) fail("The copy goes past the last row or column.");
  return { start: anchor.start, end };
}

function sourceCells(sheet: Sheet, range: CellRange): Map<string, Cell> {
  const cells = new Map<string, Cell>();
  for (const address of cellsInRange(sheet, range)) cells.set(address, structuredClone(sheet.cells[address]!));
  return cells;
}

function assertNoSplitMerge(sheet: Sheet, range: CellRange) {
  for (const text of sheet.merges ?? []) {
    const merge = parseRange(text);
    if (!merge || !rangesOverlap(merge, range)) continue;
    const inside = rangeContains(range, merge.start) && rangeContains(range, merge.end);
    if (!inside) fail(`${rangeAddress(range)} cuts through the merged range ${text}. Unmerge it first.`);
  }
}

function mergesInside(sheet: Sheet, range: CellRange): CellRange[] {
  return (sheet.merges ?? [])
    .map((text) => parseRange(text))
    .filter((merge): merge is CellRange => merge !== null)
    .filter((merge) => rangeContains(range, merge.start) && rangeContains(range, merge.end));
}

function setMerges(sheet: Sheet, merges: CellRange[]) {
  if (merges.length === 0) delete sheet.merges;
  else sheet.merges = merges.map(rangeAddress);
}

function copyRange(workbook: Workbook, op: z.infer<typeof CopyRangeOp>): OpOutcome {
  const { sheet: source, range: from } = resolveTarget(workbook, op.sheet, op.from);
  if (rangeArea(from) > maxCellsPerWrite) fail(`Copy at most ${maxCellsPerWrite} cells per op.`);
  const { sheet: target, anchor } = resolveDestination(workbook, source, op.to);
  const to = placedRange(from, anchor);
  const copied = sourceCells(source, from);
  const sourceMerges = op.paste === "all" ? mergesInside(source, from) : [];
  if (op.paste === "all") assertNoSplitMerge(target, to);
  const rows = to.start.row - from.start.row;
  const columns = to.start.column - from.start.column;
  const lost: string[] = [];
  const prefix = workbook.sheets.length > 1 ? sheetReference(target.name) : "";
  for (let row = from.start.row; row <= from.end.row; row += 1) {
    for (let column = from.start.column; column <= from.end.column; column += 1) {
      const cell = copied.get(cellAddress({ row, column }));
      const address = cellAddress({ row: row + rows, column: column + columns });
      const existing = target.cells[address];
      let next: Cell;
      if (op.paste === "formats") {
        const { style: _style, ...contents } = existing ?? {};
        next = cell?.style ? { ...contents, style: cell.style } : contents;
      } else if (op.paste === "values") {
        next = {
          ...(cell?.value !== undefined ? { value: cell.value } : {}),
          ...(existing?.style ? { style: existing.style } : {}),
        };
      } else {
        next = cell ? { ...cell } : {};
        if (next.formula !== undefined) {
          const moved = offsetRelativeReferences(next.formula, rows, columns);
          next.formula = moved.formula;
          if (moved.lost > 0) lost.push(`${prefix}${address}`);
        }
      }
      writeCell(target, address, Object.keys(next).length === 0 ? null : next);
    }
  }
  if (op.paste === "all") {
    const kept = withoutMerges(target, (merge) => rangesOverlap(merge, to));
    const placed = sourceMerges.map((merge) => ({
      start: { row: merge.start.row + rows, column: merge.start.column + columns },
      end: { row: merge.end.row + rows, column: merge.end.column + columns },
    }));
    setMerges(target, [...kept, ...placed]);
  }
  const note =
    lost.length > 0
      ? `Pasted formulas whose references would leave the sheet show #REF!: ${lost.slice(0, maxListedCells).join(", ")}.`
      : undefined;
  return { written: { sheet: target.name, range: rangeAddress(to) }, ...(note ? { note } : {}) };
}

function withoutMerges(sheet: Sheet, drop: (merge: CellRange) => boolean): CellRange[] {
  return (sheet.merges ?? [])
    .map((text) => parseRange(text))
    .filter((merge): merge is CellRange => merge !== null && !drop(merge));
}

function moveRange(workbook: Workbook, op: z.infer<typeof MoveRangeOp>, formulas: FormulaCache): OpOutcome {
  const { sheet: source, range: from } = resolveTarget(workbook, op.sheet, op.from);
  if (rangeArea(from) > maxCellsPerWrite) fail(`Move at most ${maxCellsPerWrite} cells per op.`);
  const { sheet: target, anchor } = resolveDestination(workbook, source, op.to);
  const to = placedRange(from, anchor);
  assertNoSplitMerge(source, from);
  assertNoSplitMerge(target, to);
  const rows = to.start.row - from.start.row;
  const columns = to.start.column - from.start.column;
  const sourceName = source.name.toLowerCase();
  const targetName = target.name.toLowerCase();
  const lostCells = new Set<Cell>();
  for (const each of workbook.sheets) {
    const pointsThereOnlyWithSheetName = each !== source && each !== target;
    for (const cell of Object.values(each.cells)) {
      if (cell.formula === undefined) continue;
      if (pointsThereOnlyWithSheetName && !cell.formula.includes("!")) continue;
      const rewritten = rewriteFormulaReferences(
        cell.formula,
        (reference) => {
          const named = (reference.sheet ?? each.name).toLowerCase();
          if (named === sourceName && referenceInside(reference, from)) {
            const moved = offsetReference(reference, rows, columns);
            return source === target ? moved : { ...moved, sheet: target.name };
          }
          if (named === targetName && referenceInside(reference, to)) return null;
          return reference;
        },
        formulas,
      );
      cell.formula = rewritten.formula;
      if (rewritten.lost > 0) lostCells.add(cell);
    }
  }
  const moved = cellsInRange(source, from).map((address) => [parseCell(address)!, source.cells[address]!] as const);
  const sourceMerges = mergesInside(source, from);
  for (const [position] of moved) delete source.cells[cellAddress(position)];
  for (const address of cellsInRange(target, to)) delete target.cells[address];
  for (const [position, cell] of moved) {
    target.cells[cellAddress({ row: position.row + rows, column: position.column + columns })] = cell;
  }
  setMerges(
    source,
    withoutMerges(source, (merge) => sourceMerges.some((each) => rangeAddress(each) === rangeAddress(merge))),
  );
  const placed = sourceMerges.map((merge) => ({
    start: { row: merge.start.row + rows, column: merge.start.column + columns },
    end: { row: merge.end.row + rows, column: merge.end.column + columns },
  }));
  setMerges(target, [...withoutMerges(target, (merge) => rangesOverlap(merge, to)), ...placed]);
  const lost =
    lostCells.size === 0
      ? []
      : workbook.sheets.flatMap((each) =>
          Object.entries(each.cells)
            .filter(([, cell]) => lostCells.has(cell))
            .map(([address]) => `${workbook.sheets.length > 1 ? sheetReference(each.name) : ""}${address}`),
        );
  const note =
    lost.length > 0
      ? `Formulas that pointed at the cells the move wrote over now show #REF!: ${lost.slice(0, maxListedCells).join(", ")}.`
      : undefined;
  return { written: { sheet: target.name, range: rangeAddress(to) }, ...(note ? { note } : {}) };
}

function copyName(workbook: Workbook, name: string): string {
  const taken = new Set(workbook.sheets.map((sheet) => sheet.name.toLowerCase()));
  for (let counter = 1; ; counter += 1) {
    const suffix = ` (Copy${counter === 1 ? "" : counter})`;
    const candidate = `${name.slice(0, maxSheetNameLength - suffix.length).trimEnd()}${suffix}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

function duplicateSheet(workbook: Workbook, op: z.infer<typeof DuplicateSheetOp>): OpOutcome {
  const sheet = resolveSheet(workbook, op.sheet);
  if (workbook.sheets.length >= maxWorkbookSheets) fail(`A workbook has at most ${maxWorkbookSheets} sheets.`);
  const name = op.name ?? copyName(workbook, sheet.name);
  assertFreeName(workbook, name);
  const copy: Sheet = { ...structuredClone(sheet), id: nextSheetId(workbook), name };
  const position = Math.min(op.position ?? workbook.sheets.indexOf(sheet) + 1, workbook.sheets.length);
  workbook.sheets.splice(position, 0, copy);
  return { note: `Duplicated "${sheet.name}" as "${name}", sheet ${position + 1} of ${workbook.sheets.length}.` };
}

function moveSheet(workbook: Workbook, op: z.infer<typeof MoveSheetOp>): OpOutcome {
  const sheet = resolveSheet(workbook, op.sheet);
  const rest = workbook.sheets.filter((each) => each !== sheet);
  const position = Math.min(op.position, rest.length);
  rest.splice(position, 0, sheet);
  workbook.sheets = rest;
  return { note: `"${sheet.name}" is now sheet ${position + 1} of ${workbook.sheets.length}.` };
}

function applyOne(workbook: Workbook, op: SpreadsheetOp, formulas: FormulaCache): OpOutcome {
  switch (op.op) {
    case "set_range":
      return { written: setRange(workbook, op) };
    case "clear_range":
      clearRange(workbook, op);
      return {};
    case "format_range":
      formatRange(workbook, op);
      return {};
    case "merge_range":
      mergeRange(workbook, op);
      return {};
    case "unmerge_range":
      unmergeRange(workbook, op);
      return {};
    case "resize_columns":
      resizeColumns(workbook, op);
      return {};
    case "freeze_panes":
      freezePanes(workbook, op);
      return {};
    case "add_sheet":
      addSheet(workbook, op);
      return {};
    case "rename_sheet":
      renameSheet(workbook, op);
      return {};
    case "delete_sheet":
      deleteSheet(workbook, op);
      return {};
    case "insert_rows":
    case "insert_columns":
    case "delete_rows":
    case "delete_columns":
      return changeLines(workbook, op, formulas);
    case "resize_rows":
      resizeRows(workbook, op);
      return {};
    case "hide_rows":
    case "show_rows":
      setLinesHidden(workbook, op.sheet, "rows", op.rows, op.op === "hide_rows");
      return {};
    case "hide_columns":
    case "show_columns":
      setLinesHidden(workbook, op.sheet, "columns", op.columns, op.op === "hide_columns");
      return {};
    case "set_borders":
      setBorders(workbook, op);
      return {};
    case "copy_range":
      return copyRange(workbook, op);
    case "move_range":
      return moveRange(workbook, op, formulas);
    case "duplicate_sheet":
      return duplicateSheet(workbook, op);
    case "move_sheet":
      return moveSheet(workbook, op);
  }
}

function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join(".") || "ops"}: ${issue.message}`)
    .join("; ");
}

export function applySpreadsheetOps(workbook: Workbook, ops: unknown): ApplyOpsResult {
  const parsed = SpreadsheetOps.safeParse(ops);
  if (!parsed.success) return { ok: false, message: `The ops are invalid. ${describeIssues(parsed.error)}` };
  const draft = structuredClone(workbook);
  const written: WrittenRange[] = [];
  const notes: string[] = [];
  const formulas: FormulaCache = new Map();
  for (const [index, op] of parsed.data.entries()) {
    try {
      const outcome = applyOne(draft, op, formulas);
      if (outcome.written) written.push(outcome.written);
      if (outcome.note) notes.push(outcome.note);
    } catch (error) {
      if (error instanceof OpError) return { ok: false, message: `Op ${index + 1} (${op.op}): ${error.message}` };
      throw error;
    }
  }
  const checked = Workbook.safeParse(draft);
  if (!checked.success) return { ok: false, message: `The result is invalid. ${describeIssues(checked.error)}` };
  return { ok: true, workbook: checked.data, written, notes };
}
