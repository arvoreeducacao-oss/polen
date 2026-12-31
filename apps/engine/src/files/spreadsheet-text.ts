import { workbookModelView } from "@polen/shared/spreadsheet";
import { workbookFromXlsx } from "@polen/shared/spreadsheet/office-files";
import { zipInflatesWithin } from "./zip-limits.ts";

export const attachedSpreadsheetCellLimit = 20_000;
export const projectSpreadsheetCellLimit = 200_000;

const workbookExtensions = /\.(xlsx|xlsm|xls|ods)$/i;
const workbookMimes = new Set([
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel.sheet.macroEnabled.12",
  "application/vnd.ms-excel",
  "application/vnd.oasis.opendocument.spreadsheet",
]);

export function isWorkbookFile(file: { name: string; mime: string }): boolean {
  return workbookExtensions.test(file.name) || workbookMimes.has(file.mime);
}

export function spreadsheetFileText(
  file: { name: string; mime: string },
  bytes: Uint8Array,
  {
    cellLimit = attachedSpreadsheetCellLimit,
    charLimit,
    howToEdit,
  }: { cellLimit?: number; charLimit?: number; howToEdit?: string } = {},
): string | null {
  if (!isWorkbookFile(file) || !zipInflatesWithin(bytes)) return null;
  const read = workbookFromXlsx(bytes);
  if (!read.ok) return null;
  const view = workbookModelView(read.workbook, {
    cellLimit,
    charLimit,
    remainingRowsHint: (rows, range) => `… ${rows} more rows with content in ${range} are not shown here.`,
  });
  if (!view.ok) return null;
  const heading = `Spreadsheet file "${file.name}", read as an A1 grid of each sheet.${howToEdit ? ` ${howToEdit}` : ""}`;
  return `${heading}\n\n${view.text}`;
}
