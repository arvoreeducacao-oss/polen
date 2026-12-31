import type { EditableKindSpec } from "../editable.ts";
import { workbookSearchText } from "../spreadsheet/search-text.ts";
import { Workbook, emptyWorkbook } from "../spreadsheet/workbook.ts";

export const spreadsheetSpec: EditableKindSpec<Workbook> = {
  kind: "spreadsheet",
  content: Workbook,
  empty: () => emptyWorkbook(),
  searchText: workbookSearchText,
  changes: {
    unit: "cell",
    entries: (workbook) =>
      workbook.sheets.flatMap((sheet) =>
        Object.entries(sheet.cells).map(([address, cell]) => [`${sheet.id}!${address}`, JSON.stringify(cell)] as const),
      ),
  },
};
