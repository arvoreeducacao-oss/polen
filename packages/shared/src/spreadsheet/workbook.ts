import { z } from "zod";
import { maxSheetRows, parseCell, parseColumnSpan, parseRange, rangesOverlap, type CellRange } from "./address.ts";

export const maxWorkbookSheets = 50;
export const maxCellTextLength = 32_767;
export const maxFormulaLength = 8_192;
export const maxNumberFormatLength = 100;
export const maxSheetNameLength = 31;

export const CellScalar = z.union([z.string().max(maxCellTextLength), z.number(), z.boolean()]);
export type CellScalar = z.infer<typeof CellScalar>;

export const HexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "a color like #1D6F42");

export const defaultBorderColor = "#16191A";

export const HorizontalAlignment = z.enum(["left", "center", "right"]);
export type HorizontalAlignment = z.infer<typeof HorizontalAlignment>;

export const BorderLineStyle = z.enum(["thin", "medium", "thick", "dashed", "dotted", "double"]);
export type BorderLineStyle = z.infer<typeof BorderLineStyle>;

export const BorderLine = z.object({ style: BorderLineStyle, color: HexColor }).strict();
export type BorderLine = z.infer<typeof BorderLine>;

export const CellBorders = z
  .object({
    top: BorderLine.optional(),
    right: BorderLine.optional(),
    bottom: BorderLine.optional(),
    left: BorderLine.optional(),
  })
  .strict();
export type CellBorders = z.infer<typeof CellBorders>;

export const CellStyle = z
  .object({
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    strikethrough: z.boolean().optional(),
    color: HexColor.optional(),
    fill: HexColor.optional(),
    align: HorizontalAlignment.optional(),
    wrap: z.boolean().optional(),
    numberFormat: z.string().min(1).max(maxNumberFormatLength).optional(),
    borders: CellBorders.optional(),
  })
  .strict();
export type CellStyle = z.infer<typeof CellStyle>;

export const Formula = z.string().max(maxFormulaLength).regex(/^=./s, "a formula starts with =");

export const Cell = z
  .object({
    value: CellScalar.optional(),
    formula: Formula.optional(),
    style: CellStyle.optional(),
  })
  .strict();
export type Cell = z.infer<typeof Cell>;

const CellKey = z.string().refine((key) => parseCell(key) !== null && key === key.toUpperCase() && !key.includes("$"), {
  message: "a cell address like B3",
});

const ColumnKey = z
  .string()
  .refine((key) => /^[A-Z]{1,3}$/.test(key) && parseColumnSpan(key) !== null, { message: "a column like C" });

const RowKey = z.string().refine(
  (key) => {
    if (!/^[1-9][0-9]{0,6}$/.test(key)) return false;
    return Number(key) <= maxSheetRows;
  },
  { message: "a row number like 3" },
);

const RangeText = z.string().refine((text) => parseRange(text) !== null, { message: "a range like B3:E8" });

export const ColumnSettings = z
  .object({
    width: z.number().int().min(1).max(2_000).optional(),
    hidden: z.boolean().optional(),
  })
  .strict();
export type ColumnSettings = z.infer<typeof ColumnSettings>;

export const RowSettings = z
  .object({
    height: z.number().int().min(1).max(2_000).optional(),
    hidden: z.boolean().optional(),
  })
  .strict();
export type RowSettings = z.infer<typeof RowSettings>;

export const FrozenPanes = z
  .object({
    rows: z.number().int().min(0).max(1_000),
    columns: z.number().int().min(0).max(200),
  })
  .strict();
export type FrozenPanes = z.infer<typeof FrozenPanes>;

export const SheetName = z
  .string()
  .trim()
  .min(1)
  .max(maxSheetNameLength)
  .refine((name) => !/[\\/?*[\]:]/.test(name), { message: "a sheet name cannot have \\ / ? * [ ] or :" })
  .refine((name) => !name.startsWith("'") && !name.endsWith("'"), {
    message: "a sheet name cannot start or end with an apostrophe",
  });

export const SheetId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);

export const Sheet = z
  .object({
    id: SheetId,
    name: SheetName,
    cells: z.record(CellKey, Cell),
    columns: z.record(ColumnKey, ColumnSettings).optional(),
    rows: z.record(RowKey, RowSettings).optional(),
    merges: z.array(RangeText).max(2_000).optional(),
    frozen: FrozenPanes.optional(),
  })
  .strict()
  .superRefine((sheet, context) => {
    const merges = (sheet.merges ?? []).map((text) => parseRange(text)).filter((range) => range !== null);
    for (const [index, range] of merges.entries()) {
      if (range.start.row === range.end.row && range.start.column === range.end.column) {
        context.addIssue({ code: "custom", path: ["merges", index], message: "a merge covers at least two cells" });
      }
      if (merges.slice(0, index).some((other) => rangesOverlap(other, range))) {
        context.addIssue({ code: "custom", path: ["merges", index], message: "merges cannot overlap" });
      }
    }
  });
export type Sheet = z.infer<typeof Sheet>;

export const Workbook = z
  .object({
    schemaVersion: z.literal(1),
    sheets: z.array(Sheet).min(1).max(maxWorkbookSheets),
  })
  .strict()
  .superRefine((workbook, context) => {
    const names = new Set<string>();
    const ids = new Set<string>();
    for (const [index, sheet] of workbook.sheets.entries()) {
      const name = sheet.name.toLowerCase();
      if (names.has(name)) context.addIssue({ code: "custom", path: ["sheets", index, "name"], message: "repeated" });
      if (ids.has(sheet.id)) context.addIssue({ code: "custom", path: ["sheets", index, "id"], message: "repeated" });
      names.add(name);
      ids.add(sheet.id);
    }
  });
export type Workbook = z.infer<typeof Workbook>;

export function emptyWorkbook(sheetName = "Sheet1"): Workbook {
  return { schemaVersion: 1, sheets: [{ id: "sheet-1", name: sheetName, cells: {} }] };
}

export function parseWorkbookContent(
  content: string,
): { ok: true; workbook: Workbook } | { ok: false; message: string } {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    return { ok: false, message: "The spreadsheet content is not valid JSON." };
  }
  const parsed = Workbook.safeParse(json);
  if (!parsed.success) return { ok: false, message: `The spreadsheet content is invalid: ${parsed.error.message}` };
  return { ok: true, workbook: parsed.data };
}

export function serializeWorkbook(workbook: Workbook): string {
  return JSON.stringify(workbook);
}

export function findSheet(workbook: Workbook, nameOrId: string | undefined): Sheet | null {
  if (nameOrId === undefined) return workbook.sheets[0] ?? null;
  const wanted = nameOrId.trim().toLowerCase();
  return (
    workbook.sheets.find((sheet) => sheet.name.toLowerCase() === wanted) ??
    workbook.sheets.find((sheet) => sheet.id === nameOrId) ??
    null
  );
}

export function nextSheetId(workbook: Workbook): string {
  const taken = new Set(workbook.sheets.map((sheet) => sheet.id));
  let counter = workbook.sheets.length + 1;
  while (taken.has(`sheet-${counter}`)) counter += 1;
  return `sheet-${counter}`;
}

export function usedRange(sheet: Sheet): CellRange | null {
  let range: CellRange | null = null;
  for (const key of Object.keys(sheet.cells)) {
    const cell = sheet.cells[key];
    if (!cell || (cell.value === undefined && cell.formula === undefined)) continue;
    const position = parseCell(key);
    if (!position) continue;
    range = range
      ? {
          start: {
            row: Math.min(range.start.row, position.row),
            column: Math.min(range.start.column, position.column),
          },
          end: { row: Math.max(range.end.row, position.row), column: Math.max(range.end.column, position.column) },
        }
      : { start: position, end: position };
  }
  return range;
}
