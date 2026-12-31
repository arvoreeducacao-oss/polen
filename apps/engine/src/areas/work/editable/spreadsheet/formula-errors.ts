import { sheetReference, type Workbook } from "@polen/shared/spreadsheet";

export const maxReportedFormulas = 30;

export function isFormulaError(value: unknown): boolean {
  return typeof value === "string" && /^#[A-Z0-9/]+[!?]?$/.test(value);
}

export function formulaErrorCells(workbook: Workbook): string[] {
  const found: string[] = [];
  for (const sheet of workbook.sheets) {
    const prefix = workbook.sheets.length > 1 ? sheetReference(sheet.name) : "";
    for (const [address, cell] of Object.entries(sheet.cells)) {
      if (cell.formula !== undefined && isFormulaError(cell.value)) found.push(`${prefix}${address} ${cell.value}`);
    }
  }
  return found;
}
