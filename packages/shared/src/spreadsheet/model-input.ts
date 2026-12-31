import { z } from "zod";
import { FrozenPanes, SheetName, maxWorkbookSheets, type Workbook } from "./workbook.ts";
import { columnLetters } from "./address.ts";
import { ModelCellInput, StylePatch, applySpreadsheetOps, maxCellsPerWrite, type SpreadsheetOp } from "./operations.ts";

export const SpreadsheetModelInput = z.object({
  sheets: z
    .array(
      z.object({
        name: SheetName,
        rows: z
          .array(z.array(ModelCellInput).max(500))
          .max(5_000)
          .default([])
          .describe(
            "Rows from A1 down. A text that starts with = is a formula, such as =SUM(B2:B7). Send numbers as numbers.",
          ),
        formats: z
          .array(
            z.object({
              range: z.string().trim().min(1).max(60).describe("An A1 range such as A1:F1."),
              style: StylePatch,
            }),
          )
          .max(50)
          .optional()
          .describe("Formatting to apply after the rows are written, such as a bold header or a number format."),
        columnWidths: z
          .array(z.number().int().min(20).max(1_000))
          .max(200)
          .optional()
          .describe("Widths in pixels from column A on."),
        frozen: FrozenPanes.optional().describe("Rows and columns kept in view, such as { rows: 1, columns: 0 }."),
      }),
    )
    .min(1)
    .max(maxWorkbookSheets),
});
export type SpreadsheetModelInput = z.infer<typeof SpreadsheetModelInput>;

export type WorkbookFromInputResult = { ok: true; workbook: Workbook } | { ok: false; message: string };

export function workbookFromModelInput(input: unknown): WorkbookFromInputResult {
  const parsed = SpreadsheetModelInput.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    return { ok: false, message: `The spreadsheet is invalid. ${issues}` };
  }
  const [first, ...rest] = parsed.data.sheets;
  const start: Workbook = { schemaVersion: 1, sheets: [{ id: "sheet-1", name: first!.name, cells: {} }] };
  const ops: SpreadsheetOp[] = rest.map((sheet): SpreadsheetOp => ({ op: "add_sheet", name: sheet.name }));
  for (const sheet of parsed.data.sheets) {
    const width = Math.max(0, ...sheet.rows.map((row) => row.length));
    const rowsPerWrite = Math.max(1, Math.floor(maxCellsPerWrite / Math.max(width, 1)));
    for (let start = 0; width > 0 && start < sheet.rows.length; start += rowsPerWrite) {
      const values = sheet.rows.slice(start, start + rowsPerWrite);
      if (values.every((row) => row.length === 0)) continue;
      ops.push({ op: "set_range", sheet: sheet.name, range: `A${start + 1}`, values });
    }
    for (const format of sheet.formats ?? []) {
      ops.push({ op: "format_range", sheet: sheet.name, range: format.range, style: format.style });
    }
    for (const [index, width] of (sheet.columnWidths ?? []).entries()) {
      ops.push({ op: "resize_columns", sheet: sheet.name, columns: columnLetters(index), width });
    }
    if (sheet.frozen) {
      ops.push({ op: "freeze_panes", sheet: sheet.name, rows: sheet.frozen.rows, columns: sheet.frozen.columns });
    }
  }
  if (ops.length === 0) return { ok: true, workbook: start };
  const applied = applyInChunks(start, ops);
  return applied.ok ? { ok: true, workbook: applied.workbook } : applied;
}

function applyInChunks(workbook: Workbook, ops: SpreadsheetOp[]): WorkbookFromInputResult {
  let current = workbook;
  for (let index = 0; index < ops.length; index += 100) {
    const applied = applySpreadsheetOps(current, ops.slice(index, index + 100));
    if (!applied.ok) return applied;
    current = applied.workbook;
  }
  return { ok: true, workbook: current };
}
