import { workbookFromModelInput, SpreadsheetModelInput } from "./model-input.ts";
import { workbookModelView, type ModelViewOptions } from "./model-view.ts";
import { applySpreadsheetOps, SpreadsheetOp, type WrittenRange } from "./operations.ts";
import { workbookSearchText } from "./search-text.ts";
import { Workbook, parseWorkbookContent, serializeWorkbook } from "./workbook.ts";

export type KindResult<T> = { ok: true; value: T } | { ok: false; message: string };

export const spreadsheetKind = {
  kind: "spreadsheet",
  extension: "xlsx",
  schema: Workbook,
  modelInputSchema: SpreadsheetModelInput,
  opSchema: SpreadsheetOp,
  parse(content: string): KindResult<Workbook> {
    const parsed = parseWorkbookContent(content);
    return parsed.ok ? { ok: true, value: parsed.workbook } : parsed;
  },
  serialize(workbook: Workbook): string {
    return serializeWorkbook(workbook);
  },
  fromModelInput(input: unknown): KindResult<Workbook> {
    const result = workbookFromModelInput(input);
    return result.ok ? { ok: true, value: result.workbook } : result;
  },
  toModelView(workbook: Workbook, options?: ModelViewOptions): KindResult<string> {
    const result = workbookModelView(workbook, options);
    return result.ok ? { ok: true, value: result.text } : result;
  },
  applyOps(workbook: Workbook, ops: unknown): KindResult<{ workbook: Workbook; written: WrittenRange[] }> {
    const result = applySpreadsheetOps(workbook, ops);
    return result.ok ? { ok: true, value: { workbook: result.workbook, written: result.written } } : result;
  },
  toSearchText(workbook: Workbook): string {
    return workbookSearchText(workbook);
  },
} as const;
