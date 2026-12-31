import type { Workbook } from "@polen/shared/spreadsheet";
import { workbookToXlsx } from "./office-files.ts";

const xlsxMediaType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export default async function exportXlsx(content: Workbook): Promise<Blob> {
  return new Blob([workbookToXlsx(content)], { type: xlsxMediaType });
}
