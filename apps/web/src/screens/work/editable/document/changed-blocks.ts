import {
  documentCellContent,
  isDocumentTable,
  walkDocument,
  type DocumentBlock,
  type DocumentContent,
  type DocumentTable,
} from "@polen/shared";

const cellSeparator = "#";

function ownSignature(block: DocumentBlock): string {
  return JSON.stringify([block.type, block.props ?? null, block.content ?? null]);
}

function changedCells(id: string, before: DocumentTable, after: DocumentTable): string[] | null {
  if (before.rows.length !== after.rows.length) return null;
  const cells: string[] = [];
  for (const [row, line] of after.rows.entries()) {
    const previous = before.rows[row];
    if (!previous || previous.cells.length !== line.cells.length) return null;
    line.cells.forEach((cell, column) => {
      const old = previous.cells[column];
      const same = old && JSON.stringify(documentCellContent(old)) === JSON.stringify(documentCellContent(cell));
      if (!same) cells.push(`${id}${cellSeparator}${row}:${column}`);
    });
  }
  return cells.length > 0 && cells.length <= 6 ? cells : null;
}

export function changedDocumentBlocks(previous: DocumentContent, next: DocumentContent): string[] {
  const before = new Map<string, string>();
  const tables = new Map<string, DocumentTable>();
  walkDocument(previous.blocks, (block) => {
    before.set(block.id, ownSignature(block));
    if (isDocumentTable(block.content)) tables.set(block.id, block.content);
  });
  const changed: string[] = [];
  walkDocument(next.blocks, (block) => {
    if (before.get(block.id) === ownSignature(block)) return;
    const old = tables.get(block.id);
    const cells = old && isDocumentTable(block.content) ? changedCells(block.id, old, block.content) : null;
    changed.push(...(cells ?? [block.id]));
  });
  return changed;
}

export function isChangedCell(target: string): boolean {
  return target.includes(cellSeparator);
}

export function locateDocumentBlock(host: HTMLElement, target: string): Element | null {
  const [blockId = target, cell] = target.split(cellSeparator);
  const block = host.querySelector(`.bn-block[data-id="${CSS.escape(blockId)}"] > .bn-block-content`);
  if (!cell || !block) return block;
  const [row, column] = cell.split(":").map(Number);
  return block.querySelector("table")?.rows[row ?? -1]?.cells[column ?? -1] ?? block;
}

export function locateDocumentText(host: HTMLElement, blockId: string): Element | null {
  const block = locateDocumentBlock(host, blockId);
  return block?.querySelector(".bn-inline-content") ?? block;
}
