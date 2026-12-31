import { spreadsheetSpec, type Workbook } from "@polen/shared/spreadsheet";
import { defineEditableKindView } from "../kind-view.tsx";
import { changedCells, workbookDiffText } from "./changed-cells.ts";

export const spreadsheetKindView = defineEditableKindView<Workbook>({
  spec: spreadsheetSpec,
  editor: () => import("./univer-sheet.tsx"),
  changedTargets: changedCells,
  diffText: workbookDiffText,
  exporters: [
    {
      id: "xlsx",
      extension: "xlsx",
      mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      labelKey: "sheets.exportXlsx",
      helpKey: "sheets.exportXlsxHelp",
      build: () => import("./export-xlsx.ts"),
    },
    {
      id: "csv",
      extension: "csv",
      mediaType: "text/csv",
      labelKey: "sheets.exportCsv",
      helpKey: "sheets.exportCsvHelp",
      build: () => import("./export-csv.ts"),
    },
  ],
});
