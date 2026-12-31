import { documentCellContent, type DocumentInline, type DocumentTable } from "./document.ts";

type TableCell = DocumentTable["rows"][number]["cells"][number];

export type GridSlot =
  { kind: "cell"; cell: TableCell; rows: number; columns: number } | { kind: "covered"; row: number; column: number };

export type TableGrid = { slots: (GridSlot | null)[][]; width: number };

export function cellSpan(cell: TableCell, key: "colspan" | "rowspan"): number {
  if (Array.isArray(cell)) return 1;
  const span = Number(cell.props?.[key] ?? 1);
  return Number.isInteger(span) && span > 1 ? span : 1;
}

export function tableGrid(table: DocumentTable): TableGrid {
  const slots: (GridSlot | null)[][] = table.rows.map(() => []);
  table.rows.forEach((row, rowIndex) => {
    const line = slots[rowIndex] ?? [];
    let column = 0;
    for (const cell of row.cells) {
      while (line[column]) column += 1;
      const columns = cellSpan(cell, "colspan");
      const rows = Math.min(cellSpan(cell, "rowspan"), table.rows.length - rowIndex);
      line[column] = { kind: "cell", cell, rows, columns };
      for (let down = 0; down < rows; down += 1) {
        const covered = slots[rowIndex + down] ?? [];
        for (let across = 0; across < columns; across += 1) {
          if (down === 0 && across === 0) continue;
          if (!covered[column + across]) covered[column + across] = { kind: "covered", row: rowIndex, column };
        }
      }
      column += columns;
    }
  });
  const width = Math.max(0, ...slots.map((line) => line.length));
  return { slots: slots.map((line) => Array.from({ length: width }, (_, column) => line[column] ?? null)), width };
}

function withSpans(cell: TableCell, rows: number, columns: number): Exclude<TableCell, DocumentInline[]> {
  const base = Array.isArray(cell) ? { type: "tableCell" as const, content: cell } : cell;
  const props = Object.fromEntries(
    Object.entries(base.props ?? {}).filter(([key]) => key !== "colspan" && key !== "rowspan"),
  );
  return {
    ...base,
    props: { ...props, ...(columns > 1 ? { colspan: columns } : {}), ...(rows > 1 ? { rowspan: rows } : {}) },
  };
}

function rowsOf(table: DocumentTable, slots: (GridSlot | null)[][]): DocumentTable {
  return {
    ...table,
    rows: table.rows.map((row, rowIndex) => ({
      ...row,
      cells: (slots[rowIndex] ?? []).flatMap((slot) => (slot?.kind === "cell" ? [slot.cell] : [])),
    })),
  };
}

export type GridResult = { ok: true; table: DocumentTable } | { ok: false; message: string };

export function mergeCells(table: DocumentTable, top: number, left: number, height: number, width: number): GridResult {
  const grid = tableGrid(table);
  if (height * width < 2) return { ok: false, message: "a merge needs at least two cells." };
  if (top < 0 || top + height > table.rows.length) {
    return { ok: false, message: `the table has ${table.rows.length} rows, counting its header.` };
  }
  if (left < 0 || left + width > grid.width) return { ok: false, message: `the table has ${grid.width} columns.` };
  const slots = grid.slots.map((line) => [...line]);
  const merged: DocumentInline[][] = [];
  for (let row = top; row < top + height; row += 1) {
    for (let column = left; column < left + width; column += 1) {
      const slot = slots[row]?.[column];
      if (slot?.kind === "covered" && (slot.row < top || slot.column < left)) {
        return { ok: false, message: "the cells overlap a merged cell; merge a range that holds it whole." };
      }
      if (slot?.kind === "cell") {
        if (row + slot.rows > top + height || column + slot.columns > left + width) {
          return { ok: false, message: "the cells overlap a merged cell; merge a range that holds it whole." };
        }
        const content = documentCellContent(slot.cell);
        if (content.length > 0) merged.push(content);
      }
    }
  }
  const anchor = slots[top]?.[left];
  if (anchor?.kind !== "cell") return { ok: false, message: "the first cell of the range is missing." };
  const joined = merged.flatMap((content, index) =>
    index === 0 ? content : [{ type: "text" as const, text: " ", styles: {} }, ...content],
  );
  const cell = withSpans(anchor.cell, height, width);
  for (let row = top; row < top + height; row += 1) {
    for (let column = left; column < left + width; column += 1) {
      const line = slots[row];
      if (line) line[column] = { kind: "covered", row: top, column: left };
    }
  }
  const line = slots[top];
  if (line) {
    line[left] = {
      kind: "cell",
      cell: { ...cell, content: joined },
      rows: height,
      columns: width,
    };
  }
  return { ok: true, table: rowsOf(table, slots) };
}

export function splitCell(table: DocumentTable, row: number, column: number): GridResult {
  const grid = tableGrid(table);
  const slot = grid.slots[row]?.[column];
  if (!slot) return { ok: false, message: "the table has no cell there." };
  const top = slot.kind === "covered" ? slot.row : row;
  const left = slot.kind === "covered" ? slot.column : column;
  const anchor = grid.slots[top]?.[left];
  if (anchor?.kind !== "cell" || (anchor.rows === 1 && anchor.columns === 1)) {
    return { ok: false, message: "that cell is not merged." };
  }
  const slots = grid.slots.map((line) => [...line]);
  for (let down = 0; down < anchor.rows; down += 1) {
    for (let across = 0; across < anchor.columns; across += 1) {
      const line = slots[top + down];
      if (!line) continue;
      line[left + across] =
        down === 0 && across === 0
          ? { kind: "cell", cell: withSpans(anchor.cell, 1, 1), rows: 1, columns: 1 }
          : { kind: "cell", cell: { type: "tableCell", content: [] }, rows: 1, columns: 1 };
    }
  }
  return { ok: true, table: rowsOf(table, slots) };
}
