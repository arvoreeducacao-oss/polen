import {
  columnHeader,
  hasTypedColumns,
  isSafeDocumentLink,
  polenFileIdOf,
  type DocumentBlock,
  type DocumentColumn,
  type DocumentTable,
  type DocumentInline,
} from "@polen/shared";
import { columnsOfProp, columnsProp, rowIdsOfProp, rowIdsProp } from "./column-props.ts";

export function toEditorBlocks<EditorBlock>(blocks: DocumentBlock[]): EditorBlock[] {
  return blocks.map((block) => {
    const children = toEditorBlocks<EditorBlock>(block.children ?? []);
    if (!block.content || Array.isArray(block.content)) return { ...block, children } as unknown as EditorBlock;
    const { columns, rowIds, ...table } = block.content;
    const content = { ...table, columnWidths: table.columnWidths?.map((width) => width ?? undefined) };
    const props = {
      ...block.props,
      ...(columns ? { columns: columnsProp(columns) } : {}),
      ...(rowIds ? { rows: rowIdsProp(rowIds) } : {}),
    };
    return { ...block, props, content, children } as unknown as EditorBlock;
  });
}

function safeInline(content: DocumentInline[]): DocumentInline[] {
  return content.flatMap((inline) =>
    inline.type === "link" && !isSafeDocumentLink(inline.href) ? inline.content : [inline],
  );
}

export function fromEditorBlocks(
  blocks: unknown[],
  rowIdsByBlock: ReadonlyMap<string, string[]> = new Map(),
  columnsByBlock: ReadonlyMap<string, DocumentColumn[]> = new Map(),
): DocumentBlock[] {
  return (blocks as DocumentBlock[]).map((block) => {
    const { content } = block;
    const children = fromEditorBlocks(block.children ?? [], rowIdsByBlock, columnsByBlock);
    if (block.type === "image") {
      const url = block.props?.url;
      const safeUrl = typeof url === "string" && polenFileIdOf(url) ? url : "";
      return { ...block, props: { ...block.props, url: safeUrl }, children };
    }
    if (Array.isArray(content)) return { ...block, content: safeInline(content), children };
    if (content?.type === "tableContent") {
      const rows = content.rows.map((row) => ({
        ...row,
        cells: row.cells.map((cell) =>
          Array.isArray(cell) ? safeInline(cell) : { ...cell, content: safeInline(cell.content) },
        ),
      }));
      const { columns: columnsText, rows: rowIdsText, ...props } = block.props ?? {};
      const rowIds = rowIdsByBlock.get(block.id) ?? rowIdsOfProp(rowIdsText);
      const fromCells = columnsByBlock.get(block.id);
      const headed = { ...content, rows } as DocumentTable;
      const table = {
        ...content,
        rows,
        columns: fromCells
          ? fromCells.map((column, index) => ({ ...column, header: columnHeader(headed, index) }))
          : columnsOfProp(columnsText),
        rowIds: rowIds?.length === rows.length ? rowIds : undefined,
      };
      if (!table.columns || !hasTypedColumns(table)) delete table.columns;
      if (!table.rowIds) delete table.rowIds;
      return { ...block, props, content: table, children };
    }
    return { ...block, children };
  });
}

function sortedKeys(_key: string, value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  );
}

export function sameBlocks(left: DocumentBlock[], right: DocumentBlock[]): boolean {
  return JSON.stringify(left, sortedKeys) === JSON.stringify(right, sortedKeys);
}
