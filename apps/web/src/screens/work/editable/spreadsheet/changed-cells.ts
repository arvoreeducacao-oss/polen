import { parseCell, type Workbook } from "@polen/shared/spreadsheet";

export const maxChangedCells = 400;
export const maxDiffLines = 5_000;

export type CellTarget = { sheetId: string; address: string };

export function cellTarget(sheetId: string, address: string): string {
  return `${sheetId}!${address}`;
}

export function parseCellTarget(target: string): CellTarget | null {
  const split = target.lastIndexOf("!");
  if (split <= 0 || split === target.length - 1) return null;
  return { sheetId: target.slice(0, split), address: target.slice(split + 1) };
}

export function changedCells(previous: Workbook, next: Workbook): string[] {
  const before = new Map(previous.sheets.map((sheet) => [sheet.id, sheet.cells]));
  const targets: string[] = [];
  for (const sheet of next.sheets) {
    const old = before.get(sheet.id) ?? {};
    for (const [address, cell] of Object.entries(sheet.cells)) {
      if (JSON.stringify(old[address]) === JSON.stringify(cell)) continue;
      targets.push(cellTarget(sheet.id, address));
      if (targets.length >= maxChangedCells) return targets;
    }
  }
  return targets;
}

export function workbookDiffText(workbook: Workbook): string {
  const lines: string[] = [];
  for (const sheet of workbook.sheets) {
    const ordered = Object.entries(sheet.cells)
      .map(([address, cell]) => ({ address, cell, position: parseCell(address) }))
      .filter((entry) => entry.position !== null)
      .sort((a, b) => a.position!.row - b.position!.row || a.position!.column - b.position!.column);
    for (const { address, cell } of ordered) {
      const shown = cell.formula ?? (cell.value === undefined ? "" : String(cell.value));
      if (shown === "") continue;
      lines.push(`${sheet.name}!${address}  ${shown}`);
      if (lines.length >= maxDiffLines) return lines.join("\n");
    }
  }
  return lines.join("\n");
}
