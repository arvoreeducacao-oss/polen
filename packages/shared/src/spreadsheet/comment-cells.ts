import { maxDriveCellLabelChars, type DriveCellAnchor, type DriveCellShift } from "../drive.ts";
import { cellAddress, parseRange, rangeAddress } from "./address.ts";
import { cellModelText } from "./model-view.ts";
import { applySpreadsheetOps, spreadsheetLineChange, SpreadsheetOp } from "./operations.ts";
import { lineLimit, shiftSpan, type LineChange } from "./references.ts";
import type { Workbook } from "./workbook.ts";

export type CellAnchorResult = { ok: true; anchor: DriveCellAnchor } | { ok: false; error: string };

function label(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, maxDriveCellLabelChars);
}

export function workbookCellAnchor(workbook: Workbook, sheetName: string | undefined, range: string): CellAnchorResult {
  const sheet =
    sheetName === undefined ? workbook.sheets[0] : workbook.sheets.find((candidate) => candidate.name === sheetName);
  if (!sheet) return { ok: false, error: `There is no sheet named ${sheetName ?? ""}.` };
  const parsed = parseRange(range.replaceAll("$", "").toUpperCase());
  if (!parsed) return { ok: false, error: `${range} is not a cell or a range like B3:E8.` };
  const { start, end } = parsed;
  const oneColumn = start.column === end.column;
  const header =
    oneColumn && start.row > 0 ? cellModelText(sheet.cells[cellAddress({ row: 0, column: start.column })]) : "";
  return {
    ok: true,
    anchor: {
      sheet: sheet.id,
      sheetName: sheet.name,
      range: rangeAddress(parsed),
      header: label(header),
      quote: label(cellModelText(sheet.cells[cellAddress(start)])),
    },
  };
}

export function shiftCellAnchor(anchor: DriveCellAnchor, shift: DriveCellShift): DriveCellAnchor | null {
  if (anchor.removed || anchor.sheet !== shift.sheet) return null;
  const range = parseRange(anchor.range);
  if (!range) return null;
  const rows = shift.axis === "rows";
  const span = rows
    ? { first: range.start.row, last: range.end.row }
    : { first: range.start.column, last: range.end.column };
  const change: LineChange =
    shift.type === "insert"
      ? { type: "insert", axis: shift.axis, at: shift.start, count: shift.count }
      : { type: "delete", axis: shift.axis, first: shift.start, last: shift.start + shift.count - 1 };
  const moved = shiftSpan(span, change);
  if (!moved || moved.first >= lineLimit(shift.axis)) return { ...anchor, removed: true };
  if (moved.first === span.first && moved.last === span.last) return null;
  const last = Math.min(moved.last, lineLimit(shift.axis) - 1);
  const next = rows
    ? { start: { ...range.start, row: moved.first }, end: { ...range.end, row: last } }
    : { start: { ...range.start, column: moved.first }, end: { ...range.end, column: last } };
  return { ...anchor, range: rangeAddress(next) };
}

export function workbookCellShifts(workbook: Workbook, operations: readonly unknown[]): DriveCellShift[] {
  const shifts: DriveCellShift[] = [];
  let current = workbook;
  for (const operation of operations) {
    const parsed = SpreadsheetOp.safeParse(operation);
    if (!parsed.success) return shifts;
    const line = spreadsheetLineChange(current, parsed.data);
    if (line) {
      shifts.push({ sheet: line.sheetId, axis: line.axis, type: line.type, start: line.start, count: line.count });
    }
    const applied = applySpreadsheetOps(current, [parsed.data]);
    if (!applied.ok) return shifts;
    current = applied.workbook;
  }
  return shifts;
}
