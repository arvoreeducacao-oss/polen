import { maxDrivePassageQuoteChars } from "../drive.ts";
import { documentCellContent, documentInlineText, type DocumentTable } from "./document.ts";
import { columnTypeOf } from "./document-table.ts";

export function rowQuote(table: DocumentTable, row: number): string {
  const cells = table.rows[row]?.cells ?? [];
  for (let index = 0; index < cells.length; index += 1) {
    const cell = cells[index];
    if (!cell || columnTypeOf(table, index) !== "text") continue;
    const text = documentInlineText(documentCellContent(cell)).replace(/\s+/g, " ").trim();
    if (text) return text.slice(0, maxDrivePassageQuoteChars);
  }
  return "";
}
