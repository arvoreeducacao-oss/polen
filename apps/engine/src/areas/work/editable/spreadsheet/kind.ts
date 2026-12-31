import { z } from "zod";
import {
  SpreadsheetModelInput,
  SpreadsheetOp,
  applySpreadsheetOps,
  cellAddress,
  cellModelText,
  findSheet,
  parseRange,
  sheetReference,
  splitSheetQualifiedRange,
  spreadsheetSpec,
  workbookFromModelInput,
  workbookModelView,
  type WrittenRange,
  type Workbook,
} from "@polen/shared/spreadsheet";
import type { ToolHandler } from "../../../../chat/turn-runner.ts";
import type { LiveFocus } from "../document/live-document.ts";
import { defineEditableKind, type EditableKindEntry, type EditableToolDeps } from "../kind-module.ts";
import { parseToolInput, toolDefinition } from "../../tool-schema.ts";
import { evaluateWorkbook } from "./evaluate.ts";
import { isFormulaError, maxReportedFormulas } from "./formula-errors.ts";
import { importSpreadsheetTool } from "./import-file.ts";
import { previewSpreadsheetCreate, previewSpreadsheetEdit } from "./preview.ts";
import { brand } from "@polen/shared/brand";

export const spreadsheetInstructions = [
  `${brand.name} makes real spreadsheets: create_spreadsheet gives the person an editable workbook with formulas, several sheets and formatting, which they edit next to the chat and download as Excel (.xlsx) or CSV. When someone asks for a spreadsheet, a table to calculate with or an Excel file, use it, not an HTML table, a CSV in the chat or Python. Never say ${brand.name} cannot make spreadsheets.`,
  "Spreadsheets: use create_spreadsheet for tables people will calculate with, sort or keep editing, such as budgets, forecasts and trackers. Send numbers as numbers and formulas as text that starts with =. Prefer formulas over numbers you computed yourself, so the sheet updates when an input changes, and keep inputs such as rates on their own cells or sheet.",
  "Write every formula the way English Excel does, whatever language the person writes in: English function names such as SUM, IF, VLOOKUP, XLOOKUP and IFERROR, commas between arguments, dots in decimals, and sheet names that exist. A formula that gives #NAME? or #REF! is refused and comes back to you to fix before the person sees it.",
  "To change a spreadsheet, read it first (read_artifact for the whole workbook, read_spreadsheet for one sheet or range), then call edit_spreadsheet with the version you read as baseVersion. The result lists the values of the formulas you wrote; fix any error it shows before you answer.",
  "edit_spreadsheet does what a person does in the editor: insert_rows, delete_rows, insert_columns and delete_columns move formulas, merged cells, frozen panes and sizes along the way a spreadsheet app does; copy_range pastes with formulas adjusted or only values or formats; move_range moves cells and the formulas that point at them; set_borders draws lines; resize_rows, hide_rows and hide_columns size and hide lines; duplicate_sheet and move_sheet copy and reorder sheets. Use them instead of rewriting cells by hand.",
  "When the person attaches an Excel or CSV file and wants to change it, fill it in or keep working on it, call import_spreadsheet with the file's name, then edit the spreadsheet it makes. It is an editable copy that downloads as Excel again. It keeps values, formulas, number formats, column widths and merged cells; fonts, colors, frozen panes, charts, pivot tables, images and macros stay only in the original file, so say so when the file relies on them.",
].join("\n");

const mustFixErrors = new Set(["#NAME?", "#REF!"]);

export function formulasToFix(workbook: Workbook, written: WrittenRange[] | null): string[] {
  const found: string[] = [];
  for (const sheet of workbook.sheets) {
    const prefix = workbook.sheets.length > 1 ? sheetReference(sheet.name) : "";
    const ranges = written
      ? written
          .filter((target) => findSheet(workbook, target.sheet) === sheet)
          .map((target) => parseRange(target.range))
      : null;
    for (const [address, cell] of Object.entries(sheet.cells)) {
      if (cell.formula === undefined || typeof cell.value !== "string" || !mustFixErrors.has(cell.value)) continue;
      const position = parseRange(address)?.start;
      if (
        ranges &&
        (!position ||
          !ranges.some(
            (range) =>
              range &&
              position.row >= range.start.row &&
              position.row <= range.end.row &&
              position.column >= range.start.column &&
              position.column <= range.end.column,
          ))
      )
        continue;
      found.push(`${prefix}${address} ${cell.formula} gives ${cell.value}`);
    }
  }
  return found;
}

export function formulaFixMessage(found: readonly string[]): string {
  const separators = found.some((line) => line.includes(";")) ? " Use commas, not semicolons, between arguments." : "";
  return `These formulas use names the spreadsheet does not know: ${found.slice(0, maxReportedFormulas).join("; ")}. Write them with English Excel function names such as SUM, IF, VLOOKUP, XLOOKUP and IFERROR, and with sheet and cell names that exist.${separators}`;
}

export function formulaResults(workbook: Workbook, written: WrittenRange[]): string {
  const results: string[] = [];
  const errors: string[] = [];
  for (const target of written) {
    const sheet = findSheet(workbook, target.sheet);
    const range = parseRange(target.range);
    if (!sheet || !range) continue;
    const prefix = workbook.sheets.length > 1 ? sheetReference(sheet.name) : "";
    for (let row = range.start.row; row <= range.end.row; row += 1) {
      for (let column = range.start.column; column <= range.end.column; column += 1) {
        const address = cellAddress({ row, column });
        const cell = sheet.cells[address];
        if (cell?.formula === undefined) continue;
        const line = `${prefix}${address} ${cellModelText(cell)}`;
        if (isFormulaError(cell.value)) errors.push(line);
        else results.push(line);
      }
    }
  }
  if (results.length === 0 && errors.length === 0) return "";
  const parts: string[] = [];
  if (errors.length > 0) {
    parts.push(`Formula errors: ${errors.slice(0, maxReportedFormulas).join("; ")}.`);
  }
  if (results.length > 0) {
    const shown = results.slice(0, maxReportedFormulas);
    const more = results.length > shown.length ? ` and ${results.length - shown.length} more` : "";
    parts.push(`Formula values: ${shown.join("; ")}${more}.`);
  }
  return parts.join(" ");
}

const ReadInput = z.object({
  id: z.string().min(1).describe("The spreadsheet's artifact id, such as art_abc123."),
  sheet: z.string().trim().min(1).max(100).optional().describe("The sheet's name. Leave it out for every sheet."),
  range: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .optional()
    .describe("An A1 range such as A1:F40. Leave it out for the used range."),
  version: z.number().int().min(1).optional().describe("Leave it out to read the latest version."),
});

function readSpreadsheetTool({ artifacts }: EditableToolDeps): ToolHandler {
  return {
    definition: toolDefinition(
      "read_spreadsheet",
      "Read one sheet or one range of a spreadsheet from this conversation as an A1 grid, with each formula and its value.",
      ReadInput,
    ),
    run: async (input, context) => {
      const parsed = parseToolInput(ReadInput, input);
      if (!parsed.ok) return { output: parsed.message, isError: true };
      const { id, sheet, range, version } = parsed.data;
      const artifact = await artifacts.get(id);
      if (!artifact || artifact.conversationId !== context.conversationId || artifact.kind !== "spreadsheet") {
        return { output: `No spreadsheet ${id} in this conversation.`, isError: true };
      }
      const stored = await artifacts.version(id, version ?? artifact.latestVersion);
      if (!stored) return { output: "That version does not exist.", isError: true };
      const content = spreadsheetSpec.content.safeParse(safeJson(stored.content));
      if (!content.success) return { output: "This version of the spreadsheet cannot be read.", isError: true };
      const view = workbookModelView(content.data, { sheet, range });
      if (!view.ok) return { output: view.message, isError: true };
      return {
        output: `"${artifact.title}" (spreadsheet, version ${stored.version} of ${artifact.latestVersion})\n\n${view.text}`,
        isError: false,
      };
    },
  };
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function filledColumn(operation: SpreadsheetOp): number | null {
  if (operation.op !== "set_range") return null;
  const range = parseRange(operation.range);
  if (!range) return null;
  const width = Math.max(range.end.column - range.start.column + 1, ...operation.values.map((row) => row.length));
  return width === 1 ? range.start.column : null;
}

export function spreadsheetLiveLabel(workbook: Workbook, operations: SpreadsheetOp[]): string {
  const [first] = operations;
  if (!first || first.op !== "set_range") return "";
  const column = filledColumn(first);
  if (column === null) return "";
  const sameColumn = operations.every(
    (operation) =>
      operation.op === "set_range" && operation.sheet === first.sheet && filledColumn(operation) === column,
  );
  if (!sameColumn) return "";
  const header = findSheet(workbook, first.sheet)?.cells[cellAddress({ row: 0, column })]?.value;
  return typeof header === "string" ? header.trim().slice(0, 80) : "";
}

export function spreadsheetLiveFocus(workbook: Workbook, operation: SpreadsheetOp): LiveFocus | null {
  if (!("range" in operation)) return null;
  const target = splitSheetQualifiedRange(operation.range);
  const sheet = findSheet(workbook, target.sheet ?? operation.sheet);
  const range = parseRange(target.range);
  if (!sheet || !range) return null;
  const lastRow = operation.op === "set_range" ? operation.values.findLastIndex((row) => row.length > 0) : -1;
  const lastRowValues = operation.op === "set_range" ? operation.values[lastRow] : undefined;
  const at = lastRowValues
    ? { row: range.start.row + lastRow, column: range.start.column + lastRowValues.length - 1 }
    : range.start;
  return { cell: { sheetId: sheet.id, row: at.row, column: at.column } };
}

export const spreadsheetKindEntry: EditableKindEntry = defineEditableKind<
  Workbook,
  SpreadsheetModelInput,
  SpreadsheetOp
>({
  spec: spreadsheetSpec,
  noun: "spreadsheet",
  instructions: spreadsheetInstructions,
  createInput: SpreadsheetModelInput,
  operation: SpreadsheetOp,
  create: async (input) => {
    const created = workbookFromModelInput(input);
    if (!created.ok) throw new Error(created.message);
    const evaluated = (await evaluateWorkbook(created.workbook)).workbook;
    const toFix = formulasToFix(evaluated, null);
    if (toFix.length > 0) {
      throw new Error(
        `${formulaFixMessage(toFix)} Nothing was created. Call create_spreadsheet again with the formulas fixed.`,
      );
    }
    return evaluated;
  },
  apply: async (content, operations) => {
    const applied = applySpreadsheetOps(content, operations);
    if (!applied.ok) return applied;
    const evaluated = await evaluateWorkbook(applied.workbook);
    const toFix = formulasToFix(evaluated.workbook, applied.written);
    if (toFix.length > 0) return { ok: false, message: formulaFixMessage(toFix) };
    const results = formulaResults(evaluated.workbook, applied.written);
    return { ok: true, content: evaluated.workbook, summary: [...applied.notes, results].filter(Boolean).join(" ") };
  },
  liveLabel: spreadsheetLiveLabel,
  liveFocus: spreadsheetLiveFocus,
  modelView: (content) => {
    const view = workbookModelView(content);
    return view.ok ? view.text : view.message;
  },
  extraTools: (deps) => [readSpreadsheetTool(deps), importSpreadsheetTool(deps)],
  previewCreate: previewSpreadsheetCreate,
  previewEdit: previewSpreadsheetEdit,
});
