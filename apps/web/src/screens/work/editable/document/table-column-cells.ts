import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { DocumentColumn } from "@polen/shared";
import { columnsOfProp } from "./column-props.ts";
import { followHistory, isRemoteChange } from "./table-row-ids.ts";

export const columnAttribute = "column";

type HeadCell = { pos: number; column: DocumentColumn | null; raw: string };
type TableSpot = { blockId: string; pos: number; node: ProseMirrorNode; head: HeadCell[] };

export function columnOfAttribute(value: unknown): DocumentColumn | null {
  if (typeof value !== "string" || !value) return null;
  try {
    const parsed = DocumentColumn.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function columnAttributeOf(column: DocumentColumn | undefined): string {
  if (!column) return "";
  const stored: Record<string, unknown> = { ...column };
  delete stored.header;
  return JSON.stringify(stored);
}

function tablesOf(doc: ProseMirrorNode): TableSpot[] {
  const tables: TableSpot[] = [];
  doc.descendants((node, pos, parent) => {
    if (node.type.name !== "table") return true;
    const blockId = typeof parent?.attrs.id === "string" ? parent.attrs.id : null;
    if (!blockId) return false;
    const head: HeadCell[] = [];
    const first = node.firstChild;
    if (first?.type.name === "tableRow") {
      first.forEach((cell, offset) => {
        const raw = typeof cell.attrs[columnAttribute] === "string" ? (cell.attrs[columnAttribute] as string) : "";
        const span = typeof cell.attrs.colspan === "number" && cell.attrs.colspan > 1 ? cell.attrs.colspan : 1;
        const spot = { pos: pos + 2 + offset, column: columnOfAttribute(raw), raw };
        head.push(spot);
        for (let extra = 1; extra < span; extra += 1) head.push({ ...spot, column: null, raw: "" });
      });
    }
    tables.push({ blockId, pos, node, head });
    return false;
  });
  return tables;
}

const columnsCache = new WeakMap<ProseMirrorNode, Map<string, DocumentColumn[]>>();

export function tableColumnsOf(doc: ProseMirrorNode): Map<string, DocumentColumn[]> {
  const cached = columnsCache.get(doc);
  if (cached) return cached;
  const result = new Map<string, DocumentColumn[]>();
  for (const table of tablesOf(doc)) {
    if (!table.head.some((cell) => cell.column)) continue;
    result.set(
      table.blockId,
      table.head.map((cell) => cell.column ?? { type: "text" }),
    );
  }
  columnsCache.set(doc, result);
  return result;
}

function writeColumns(tr: Transaction, table: TableSpot, columns: readonly (DocumentColumn | undefined)[]): boolean {
  let changed = false;
  const written = new Set<number>();
  table.head.forEach((cell, index) => {
    if (written.has(cell.pos)) return;
    written.add(cell.pos);
    const next = columnAttributeOf(columns[index]);
    if (next === cell.raw) return;
    tr.setNodeAttribute(cell.pos, columnAttribute, next);
    changed = true;
  });
  return changed;
}

export function setTableColumns(
  tr: Transaction,
  blockId: string,
  columns: readonly DocumentColumn[] | undefined,
): boolean {
  const table = tablesOf(tr.doc).find((spot) => spot.blockId === blockId);
  return table ? writeColumns(tr, table, columns ?? []) : false;
}

export function withColumnCells(oldDoc: ProseMirrorNode | null, tr: Transaction): Transaction | null {
  const before = oldDoc ? tableColumnsOf(oldDoc) : new Map<string, DocumentColumn[]>();
  let changed = false;
  for (const table of tablesOf(tr.doc)) {
    const seed = columnsOfProp(table.node.attrs.columns);
    const hasCells = table.head.some((cell) => cell.column);
    const previous = before.get(table.blockId);
    const source = seed ?? (!hasCells && previous?.length === table.head.length ? previous : undefined);
    if (source && !hasCells) changed = writeColumns(tr, table, source) || changed;
    if (seed) {
      tr.setNodeAttribute(table.pos, "columns", "");
      changed = true;
    }
  }
  return changed ? tr : null;
}

export const tableColumnCellsKey = new PluginKey("tableColumnCells");

export const tableColumnCellsExtension = Extension.create({
  name: "tableColumnCells",
  addGlobalAttributes() {
    return [
      { types: ["tableCell", "tableHeader"], attributes: { [columnAttribute]: { default: "", rendered: false } } },
    ];
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: tableColumnCellsKey,
        appendTransaction(transactions, oldState: EditorState, newState: EditorState) {
          if (!transactions.some((tr) => tr.docChanged && !isRemoteChange(tr))) return null;
          const tr = withColumnCells(oldState.doc, newState.tr);
          return tr ? followHistory(transactions, tr) : null;
        },
      }),
    ];
  },
});

export function seedColumnCells(editor: { transact<T>(callback: (tr: Transaction) => T): T }): void {
  editor.transact((tr) => {
    if (withColumnCells(null, tr)) tr.setMeta("addToHistory", false);
  });
}
