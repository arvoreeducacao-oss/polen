import { describe, expect, it } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import type { DocumentBlock, DocumentTable } from "@polen/shared";
import { toEditorBlocks } from "./editor-blocks.ts";
import { idCellRanges } from "./id-cells.ts";
import { seedColumnCells } from "./table-column-cells.ts";
import { typedTableSpec } from "./table-columns.tsx";

const schema = BlockNoteSchema.create({
  blockSpecs: { paragraph: defaultBlockSpecs.paragraph, table: typedTableSpec },
});

const text = (value: string) => [{ type: "text" as const, text: value, styles: {} }];

function editorWith(columns: DocumentTable["columns"]) {
  const table: DocumentTable = {
    type: "tableContent",
    headerRows: 1,
    ...(columns ? { columns } : {}),
    rows: [
      { cells: [text("Item"), text("#")] },
      { cells: [text("Margins"), text("1")] },
      { cells: [text("Shared reading"), text("2")] },
    ],
  };
  const block = { id: "items", type: "table", props: {}, content: table, children: [] } as unknown as DocumentBlock;
  const editor = BlockNoteEditor.create({ schema, tables: { headers: true }, initialContent: toEditorBlocks([block]) });
  seedColumnCells(editor);
  return editor;
}

describe("id cells", () => {
  it("marks the body cells of an id column, and not its header or the other columns", () => {
    const editor = editorWith([
      { type: "text", header: "Item" },
      { type: "id", header: "#", next: 3 },
    ]);
    const doc = editor.prosemirrorState.doc;
    const marked = idCellRanges(doc).map(({ from, to }) => doc.textBetween(from, to));
    expect(marked).toEqual(["1", "2"]);
  });

  it("marks nothing in a table without an id column", () => {
    const editor = editorWith([
      { type: "text", header: "Item" },
      { type: "number", header: "#" },
    ]);
    expect(idCellRanges(editor.prosemirrorState.doc)).toEqual([]);
  });
});
