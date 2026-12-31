import { parseCell } from "./address.ts";
import type { Workbook } from "./workbook.ts";

export const maxSpreadsheetSearchTextLength = 200_000;

export function workbookSearchText(workbook: Workbook): string {
  const parts: string[] = [];
  let length = 0;
  const push = (text: string) => {
    if (length >= maxSpreadsheetSearchTextLength) return;
    parts.push(text);
    length += text.length + 1;
  };
  for (const sheet of workbook.sheets) {
    push(sheet.name);
    const ordered = Object.entries(sheet.cells)
      .map(([address, cell]) => ({ position: parseCell(address), cell }))
      .filter((entry) => entry.position !== null)
      .sort((a, b) => a.position!.row - b.position!.row || a.position!.column - b.position!.column);
    for (const { cell } of ordered) {
      if (cell.value === undefined || cell.value === "") continue;
      if (typeof cell.value === "boolean") continue;
      push(String(cell.value));
    }
  }
  return parts.join("\n").slice(0, maxSpreadsheetSearchTextLength);
}
