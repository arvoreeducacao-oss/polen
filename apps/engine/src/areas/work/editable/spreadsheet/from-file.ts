import {
  maxImportedBytes,
  workbookFromCsv,
  workbookFromXlsx,
  type ImportResult,
} from "@polen/shared/spreadsheet/office-files";
import { isWorkbookFile } from "../../../../files/spreadsheet-text.ts";
import { zipInflatesWithin } from "../../../../files/zip-limits.ts";
import { evaluateWorkbook } from "./evaluate.ts";

const delimitedExtensions = /\.(csv|tsv)$/i;
const delimitedMimes = new Set(["text/csv", "text/tab-separated-values"]);

function isDelimitedFile(file: { name: string; mime: string }): boolean {
  return delimitedExtensions.test(file.name) || delimitedMimes.has(file.mime);
}

function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, "").trim() || name;
}

type SpreadsheetFile = { name: string; mime: string; size: number };

export function isSpreadsheetFile(file: { name: string; mime: string }): boolean {
  return isWorkbookFile(file) || isDelimitedFile(file);
}

export function spreadsheetTitle(name: string): string {
  return baseName(name).slice(0, 120);
}

function importFile(file: SpreadsheetFile, bytes: Uint8Array): ImportResult {
  if (file.size > maxImportedBytes || bytes.byteLength > maxImportedBytes) return { ok: false, reason: "too_large" };
  if (isWorkbookFile(file))
    return zipInflatesWithin(bytes) ? workbookFromXlsx(bytes) : { ok: false, reason: "too_large" };
  return workbookFromCsv(new TextDecoder().decode(bytes), baseName(file.name));
}

export type SpreadsheetFromFile =
  | { ok: true; workbook: Awaited<ReturnType<typeof evaluateWorkbook>>["workbook"] }
  | { ok: false; reason: Exclude<ImportResult, { ok: true }>["reason"] | "not_a_spreadsheet" };

export async function spreadsheetFromFile(file: SpreadsheetFile, bytes: Uint8Array): Promise<SpreadsheetFromFile> {
  if (!isSpreadsheetFile(file)) return { ok: false, reason: "not_a_spreadsheet" };
  const imported = importFile(file, bytes);
  if (!imported.ok) return imported;
  const evaluated = await evaluateWorkbook(imported.workbook);
  return { ok: true, workbook: evaluated.workbook };
}
