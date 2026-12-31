import { findSheet, type Workbook } from "@polen/shared/spreadsheet";
import type { EditableExportContext } from "../kind-view.tsx";
import { activeSheetOf } from "./active-sheet.ts";
import { sheetToCsv } from "./office-files.ts";

export default async function exportCsv(content: Workbook, context: EditableExportContext): Promise<Blob> {
  const openSheet = activeSheetOf(context.artifactId);
  const sheet = (openSheet ? findSheet(content, openSheet) : null) ?? content.sheets[0]!;
  return new Blob([sheetToCsv(sheet)], { type: "text/csv;charset=utf-8" });
}
