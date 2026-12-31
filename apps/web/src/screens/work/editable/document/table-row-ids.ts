import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { newOptionId, positionalRowId, rowIdShape } from "@polen/shared";
import { rowIdsOfProp } from "./column-props.ts";

export const rowIdAttribute = "rowId";

const remoteChangeMeta = "y-sync$";

type RowSpot = { pos: number; id: string | null; signature: string };
type TableSpot = { blockId: string; pos: number; node: ProseMirrorNode; rows: RowSpot[] };

function validRowId(value: unknown): string | null {
  return typeof value === "string" && rowIdShape.test(value) ? value : null;
}

function rowSignature(row: ProseMirrorNode): string {
  const cells: string[] = [];
  row.forEach((cell) => cells.push(cell.textContent.trim()));
  return cells.join("\u0000");
}

function tablesOf(doc: ProseMirrorNode): TableSpot[] {
  const tables: TableSpot[] = [];
  doc.descendants((node, pos, parent) => {
    if (node.type.name !== "table") return true;
    const blockId = typeof parent?.attrs.id === "string" ? parent.attrs.id : null;
    if (!blockId) return false;
    const rows: RowSpot[] = [];
    node.forEach((row, offset) => {
      if (row.type.name !== "tableRow") return;
      rows.push({ pos: pos + 1 + offset, id: validRowId(row.attrs[rowIdAttribute]), signature: rowSignature(row) });
    });
    tables.push({ blockId, pos, node, rows });
    return false;
  });
  return tables;
}

export function tableRowIdsOf(doc: ProseMirrorNode): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const table of tablesOf(doc)) {
    const ids = table.rows.map((row) => row.id);
    if (ids.every((id): id is string => id !== null) && new Set(ids).size === ids.length)
      result.set(table.blockId, ids);
  }
  return result;
}

export function placeRowIds(
  previous: readonly { id: string; signature: string }[],
  current: readonly { id: string | null; signature: string }[],
): string[] {
  const taken = new Set<string>();
  const placed: (string | null)[] = current.map((row) => {
    if (!row.id || taken.has(row.id)) return null;
    taken.add(row.id);
    return row.id;
  });
  const free = previous.filter((row) => !taken.has(row.id));
  const claim = (id: string | undefined): string | null => {
    if (!id || taken.has(id)) return null;
    taken.add(id);
    return id;
  };
  current.forEach((row, index) => {
    if (placed[index]) return;
    const sameSpot = previous[index];
    if (sameSpot && sameSpot.signature === row.signature) placed[index] = claim(sameSpot.id);
    if (placed[index]) return;
    const match = free.find((candidate) => candidate.signature === row.signature && !taken.has(candidate.id));
    placed[index] = claim(match?.id);
  });
  current.forEach((_, index) => {
    if (placed[index]) return;
    placed[index] = claim(previous[index]?.id);
  });
  return placed.map((id) => {
    if (id) return id;
    const fresh = newOptionId(taken);
    taken.add(fresh);
    return fresh;
  });
}

export function withRowIds(oldDoc: ProseMirrorNode | null, tr: Transaction): Transaction | null {
  const before = new Map(oldDoc ? tablesOf(oldDoc).map((table) => [table.blockId, table]) : []);
  let changed = false;
  for (const table of tablesOf(tr.doc)) {
    const ids = table.rows.map((row) => row.id);
    const seed = rowIdsOfProp(table.node.attrs.rows);
    const settled = ids.every((id) => id !== null) && new Set(ids).size === ids.length;
    if (settled && !seed) continue;
    if (!settled) {
      const earlier = before.get(table.blockId);
      const previous =
        seed?.length === table.rows.length
          ? seed.map((id, index) => ({ id, signature: table.rows[index]?.signature ?? "" }))
          : earlier
            ? earlier.rows.flatMap((row) => (row.id ? [{ id: row.id, signature: row.signature }] : []))
            : table.rows.map((row, index) => ({ id: positionalRowId(index), signature: row.signature }));
      const placed = placeRowIds(previous, table.rows);
      table.rows.forEach((row, index) => {
        if (row.id !== placed[index]) tr.setNodeAttribute(row.pos, rowIdAttribute, placed[index]);
      });
    }
    if (seed) tr.setNodeAttribute(table.pos, "rows", "");
    changed = true;
  }
  return changed ? tr : null;
}

export function isRemoteChange(tr: Transaction): boolean {
  const meta = tr.getMeta(remoteChangeMeta) as { isChangeOrigin?: boolean } | undefined;
  return meta?.isChangeOrigin === true;
}

export function followHistory(transactions: readonly Transaction[], tr: Transaction): Transaction {
  const recorded = transactions.some((each) => each.docChanged && each.getMeta("addToHistory") !== false);
  return recorded ? tr : tr.setMeta("addToHistory", false);
}

export const tableRowIdsKey = new PluginKey("tableRowIds");

export const tableRowIdsExtension = Extension.create({
  name: "tableRowIds",
  addGlobalAttributes() {
    return [
      {
        types: ["tableRow"],
        attributes: {
          [rowIdAttribute]: {
            default: null,
            parseHTML: (element: HTMLElement) => validRowId(element.getAttribute("data-row-id")),
            renderHTML: (attributes: Record<string, unknown>) => {
              const id = validRowId(attributes[rowIdAttribute]);
              return id ? { "data-row-id": id } : {};
            },
          },
        },
      },
    ];
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: tableRowIdsKey,
        appendTransaction(transactions, oldState: EditorState, newState: EditorState) {
          if (!transactions.some((tr) => tr.docChanged && !isRemoteChange(tr))) return null;
          const tr = withRowIds(oldState.doc, newState.tr);
          return tr ? followHistory(transactions, tr) : null;
        },
      }),
    ];
  },
});

export function seedRowIds(editor: { transact<T>(callback: (tr: Transaction) => T): T }): void {
  editor.transact((tr) => {
    if (withRowIds(null, tr)) tr.setMeta("addToHistory", false);
  });
}
