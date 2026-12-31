import {
  columnName,
  documentBlockText,
  documentCellContent,
  documentInlineText,
  normalizeTypedTable,
  type DocumentBlock,
  type DocumentInline,
  type DocumentTable,
} from "@polen/shared";

type TableCell = DocumentTable["rows"][number]["cells"][number];
type TableRow = DocumentTable["rows"][number];

export type CellChange = {
  kind: "cell";
  blockId: string;
  rowId: string;
  column: number;
  rowLabel: string;
  columnLabel: string;
  copy: DocumentInline[] | null;
  now: DocumentInline[] | null;
};

export type BlockChange = {
  kind: "block";
  blockId: string;
  label: string;
  copy: DocumentBlock | null;
  now: DocumentBlock | null;
  after: string | null;
};

export type RowChange = {
  kind: "row";
  blockId: string;
  rowId: string;
  rowLabel: string;
  columnLabels: string[];
  copy: TableRow | null;
  now: TableRow | null;
};

export type CopyChange = CellChange | RowChange | BlockChange;

export type CopyComparison = { mine: CopyChange[]; later: CopyChange[] };

export type BlockOperations = {
  update: DocumentBlock[];
  insert: { after: string | null; block: DocumentBlock }[];
  remove: string[];
};

function stable(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)))
      : inner,
  );
}

function setStyles(styles: Record<string, unknown> | undefined): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(styles ?? {}).filter(([, value]) => value !== false && value !== "" && value != null),
  );
}

function comparableInline(content: readonly DocumentInline[]): unknown[] {
  const runs: unknown[] = [];
  for (const inline of content) {
    if (inline.type !== "text") {
      runs.push(
        inline.type === "link"
          ? { type: "link", href: inline.href, content: comparableInline(inline.content) }
          : inline,
      );
      continue;
    }
    if (!inline.text) continue;
    const styles = setStyles(inline.styles);
    const previous = runs.at(-1) as { type?: string; text?: string; styles?: unknown } | undefined;
    if (previous?.type === "text" && stable(previous.styles) === stable(styles)) {
      runs[runs.length - 1] = { ...previous, text: `${previous.text ?? ""}${inline.text}` };
    } else runs.push({ type: "text", text: inline.text, styles });
  }
  return runs;
}

function chosenProps(props: Record<string, unknown> | undefined): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(props ?? {}).filter(
      ([key, value]) => value !== "default" && !(key === "textAlignment" && value === "left"),
    ),
  );
}

function comparableRow(row: TableRow): unknown[] {
  return row.cells.map((cell) => comparableInline(documentCellContent(cell)));
}

function comparableBlock(block: DocumentBlock): unknown {
  const table = tableOf(block);
  const content = Array.isArray(block.content)
    ? comparableInline(block.content)
    : table
      ? table.rows.map(comparableRow)
      : block.content;
  return {
    type: block.type,
    props: chosenProps(block.props as Record<string, unknown> | undefined),
    content,
    children: (block.children ?? []).map(comparableBlock),
  };
}

function comparable(value: DocumentInline[] | DocumentBlock | TableRow | null | undefined): unknown {
  if (value == null) return null;
  if (Array.isArray(value)) return comparableInline(value);
  if ("cells" in value) return comparableRow(value);
  return comparableBlock(value);
}

function same(
  left: DocumentInline[] | DocumentBlock | TableRow | null | undefined,
  right: DocumentInline[] | DocumentBlock | TableRow | null | undefined,
): boolean {
  return stable(comparable(left)) === stable(comparable(right));
}

function tableOf(block: DocumentBlock | undefined): DocumentTable | null {
  const content = block?.content;
  return content && !Array.isArray(content) && content.type === "tableContent" ? content : null;
}

function rowsById(table: DocumentTable): Map<string, TableRow> {
  const rows = new Map<string, TableRow>();
  table.rowIds?.forEach((id, index) => {
    const row = table.rows[index];
    if (row && index >= (table.headerRows ?? 0)) rows.set(id, row);
  });
  return rows;
}

function cellContent(row: TableRow | undefined, column: number): DocumentInline[] | null {
  const cell = row?.cells[column];
  return cell ? documentCellContent(cell) : null;
}

function rowLabel(row: TableRow | undefined): string {
  const first = row?.cells[0];
  return first ? documentInlineText(documentCellContent(first)).trim() : "";
}

function normalized(blocks: readonly DocumentBlock[]): DocumentBlock[] {
  return blocks.map((block) => {
    const table = tableOf(block);
    return table ? { ...block, content: normalizeTypedTable(table) } : block;
  });
}

function flatten(blocks: readonly DocumentBlock[]): { block: DocumentBlock; after: string | null }[] {
  return blocks.map((block, index) => ({ block, after: index > 0 ? (blocks[index - 1]?.id ?? null) : null }));
}

function blocksById(blocks: readonly DocumentBlock[]): Map<string, DocumentBlock> {
  return new Map(blocks.map((block) => [block.id, block]));
}

function diff(base: readonly DocumentBlock[], next: readonly DocumentBlock[]): CopyChange[] {
  const before = blocksById(base);
  const changes: CopyChange[] = [];
  for (const { block, after } of flatten(next)) {
    const previous = before.get(block.id);
    const table = tableOf(block);
    const previousTable = tableOf(previous);
    if (table && previousTable && table.rowIds && previousTable.rowIds) {
      const previousRows = rowsById(previousTable);
      for (const [rowId, row] of rowsById(table)) {
        const previousRow = previousRows.get(rowId);
        if (!previousRow) {
          changes.push({
            kind: "row",
            blockId: block.id,
            rowId,
            rowLabel: rowLabel(row),
            columnLabels: row.cells.map((_cell, column) => columnName(table, column)),
            copy: row,
            now: null,
          });
          continue;
        }
        row.cells.forEach((_cell, column) => {
          const copy = cellContent(row, column);
          if (same(copy, cellContent(previousRow, column))) return;
          changes.push({
            kind: "cell",
            blockId: block.id,
            rowId,
            column,
            rowLabel: rowLabel(row),
            columnLabel: columnName(table, column),
            copy,
            now: null,
          });
        });
      }
      const kept = rowsById(table);
      for (const [rowId, previousRow] of previousRows) {
        if (kept.has(rowId)) continue;
        changes.push({
          kind: "row",
          blockId: block.id,
          rowId,
          rowLabel: rowLabel(previousRow),
          columnLabels: previousRow.cells.map((_cell, column) => columnName(previousTable, column)),
          copy: null,
          now: null,
        });
      }
      continue;
    }
    if (previous && same(previous, block)) continue;
    changes.push({ kind: "block", blockId: block.id, label: documentBlockText(block), copy: block, now: null, after });
  }
  const kept = new Set(next.map((block) => block.id));
  for (const block of base) {
    if (!kept.has(block.id)) {
      changes.push({
        kind: "block",
        blockId: block.id,
        label: documentBlockText(block),
        copy: null,
        now: null,
        after: null,
      });
    }
  }
  return changes;
}

function keyOf(change: CopyChange): string {
  if (change.kind === "cell") return `${change.blockId}:${change.rowId}:${change.column}`;
  if (change.kind === "row") return `${change.blockId}:${change.rowId}`;
  return change.blockId;
}

type ChangeValue = DocumentInline[] | DocumentBlock | TableRow | null;

function valueIn(change: CopyChange, blocks: Map<string, DocumentBlock>): ChangeValue {
  const block = blocks.get(change.blockId);
  if (change.kind === "block") return block ?? null;
  const table = tableOf(block);
  const row = table ? rowsById(table).get(change.rowId) : undefined;
  if (change.kind === "row") return row ?? null;
  return table ? cellContent(row, change.column) : null;
}

function withValues(change: CopyChange, copy: ChangeValue, now: ChangeValue): CopyChange {
  if (change.kind === "cell")
    return { ...change, copy: copy as DocumentInline[] | null, now: now as DocumentInline[] | null };
  if (change.kind === "row") return { ...change, copy: copy as TableRow | null, now: now as TableRow | null };
  return { ...change, copy: copy as DocumentBlock | null, now: now as DocumentBlock | null };
}

export function compareCopy(
  base: readonly DocumentBlock[],
  copy: readonly DocumentBlock[],
  now: readonly DocumentBlock[],
): CopyComparison {
  const [baseBlocks, copyBlocks, nowBlocks] = [normalized(base), normalized(copy), normalized(now)];
  const current = blocksById(nowBlocks);
  const fromCopy = blocksById(copyBlocks);
  const mine = diff(baseBlocks, copyBlocks).flatMap((change): CopyChange[] => {
    const value = valueIn(change, current);
    return same(value, change.copy) ? [] : [withValues(change, change.copy, value)];
  });
  const touched = new Set(mine.map(keyOf));
  const later = diff(baseBlocks, nowBlocks).flatMap((change): CopyChange[] => {
    if (touched.has(keyOf(change))) return [];
    const copyValue = valueIn(change, fromCopy);
    return same(copyValue, change.copy) ? [] : [withValues(change, copyValue, change.copy)];
  });
  return { mine, later };
}

function withCell(row: TableRow, column: number, content: DocumentInline[] | null): TableRow {
  const cells = [...row.cells];
  const cell: TableCell | undefined = cells[column];
  const value = content ?? [];
  cells[column] = cell && !Array.isArray(cell) ? { ...cell, content: value } : value;
  return { ...row, cells };
}

function emptyRow(width: number): TableRow {
  return { cells: Array.from({ length: width }, () => []) };
}

export function copyOperations(
  now: readonly DocumentBlock[],
  copy: readonly DocumentBlock[],
  changes: readonly CopyChange[],
): BlockOperations {
  const current = blocksById(normalized(now));
  const fromCopy = blocksById(normalized(copy));
  const tables = new Map<string, DocumentTable>();
  const operations: BlockOperations = { update: [], insert: [], remove: [] };
  for (const change of changes) {
    if (change.kind === "block") {
      if (!change.copy) {
        if (current.has(change.blockId)) operations.remove.push(change.blockId);
      } else if (current.has(change.blockId)) {
        operations.update.push(change.copy);
      } else {
        operations.insert.push({ after: change.after, block: change.copy });
      }
      continue;
    }
    const table = tables.get(change.blockId) ?? tableOf(current.get(change.blockId));
    if (!table?.rowIds) continue;
    const width = table.rows[0]?.cells.length ?? 0;
    if (change.kind === "row") {
      const at = table.rowIds.indexOf(change.rowId);
      if (!change.copy) {
        if (at >= 0) {
          tables.set(change.blockId, {
            ...table,
            rows: table.rows.filter((_row, index) => index !== at),
            rowIds: table.rowIds.filter((_id, index) => index !== at),
          });
        }
        continue;
      }
      if (at >= 0) continue;
      const copyRow = change.copy;
      const added = { ...copyRow, cells: Array.from({ length: width }, (_, column) => copyRow.cells[column] ?? []) };
      tables.set(change.blockId, { ...table, rows: [...table.rows, added], rowIds: [...table.rowIds, change.rowId] });
      continue;
    }
    if (change.column >= width) continue;
    const index = table.rowIds.indexOf(change.rowId);
    if (index >= 0) {
      const rows = [...table.rows];
      rows[index] = withCell(rows[index] ?? emptyRow(width), change.column, change.copy);
      tables.set(change.blockId, { ...table, rows });
      continue;
    }
    const copyRow = rowsById(tableOf(fromCopy.get(change.blockId)) ?? table).get(change.rowId);
    const added = copyRow
      ? { ...copyRow, cells: Array.from({ length: width }, (_, column) => copyRow.cells[column] ?? []) }
      : withCell(emptyRow(width), change.column, change.copy);
    tables.set(change.blockId, { ...table, rows: [...table.rows, added], rowIds: [...table.rowIds, change.rowId] });
  }
  for (const [blockId, table] of tables) {
    const block = current.get(blockId);
    if (block) operations.update.push({ ...block, content: table });
  }
  return operations;
}
