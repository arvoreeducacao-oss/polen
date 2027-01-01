import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { tableColumnsOf } from "./table-column-cells.ts";

export const idCellClass = "document-id-cell";

export function cellRangesOf(
  doc: ProseMirrorNode,
  wanted: (columnType: string) => boolean,
): { from: number; to: number }[] {
  const columns = tableColumnsOf(doc);
  const ranges: { from: number; to: number }[] = [];
  doc.descendants((node, pos, parent) => {
    if (node.type.name !== "table") return true;
    const blockId = typeof parent?.attrs.id === "string" ? parent.attrs.id : null;
    const types = blockId ? columns.get(blockId) : undefined;
    if (!types?.some((column) => wanted(column.type))) return false;
    node.forEach((row, rowOffset) => {
      let column = 0;
      row.forEach((cell, cellOffset) => {
        const span = typeof cell.attrs.colspan === "number" && cell.attrs.colspan > 1 ? cell.attrs.colspan : 1;
        const kind = types[column]?.type;
        if (cell.type.name === "tableCell" && kind !== undefined && wanted(kind)) {
          const from = pos + 1 + rowOffset + 1 + cellOffset;
          ranges.push({ from, to: from + cell.nodeSize });
        }
        column += span;
      });
    });
    return false;
  });
  return ranges;
}

export function idCellRanges(doc: ProseMirrorNode): { from: number; to: number }[] {
  return cellRangesOf(doc, (columnType) => columnType === "id");
}

const decorationsCache = new WeakMap<ProseMirrorNode, DecorationSet>();

function idCellDecorations(doc: ProseMirrorNode): DecorationSet {
  const cached = decorationsCache.get(doc);
  if (cached) return cached;
  const decorations = DecorationSet.create(
    doc,
    idCellRanges(doc).map(({ from, to }) =>
      Decoration.node(from, to, { class: idCellClass, contenteditable: "false" }),
    ),
  );
  decorationsCache.set(doc, decorations);
  return decorations;
}

export const idCellsKey = new PluginKey("idCells");

export const idCellsExtension = Extension.create({
  name: "idCells",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: idCellsKey,
        props: { decorations: (state) => idCellDecorations(state.doc) },
      }),
    ];
  },
});
