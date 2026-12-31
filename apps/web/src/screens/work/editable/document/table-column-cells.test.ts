import { describe, expect, it } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState, Plugin } from "@tiptap/pm/state";
import { addColumn, TableMap } from "@tiptap/pm/tables";
import type { DocumentBlock, DocumentColumn, DocumentTable } from "@polen/shared";
import { fromEditorBlocks, toEditorBlocks } from "./editor-blocks.ts";
import {
  columnAttribute,
  seedColumnCells,
  setTableColumns,
  tableColumnCellsKey,
  tableColumnsOf,
} from "./table-column-cells.ts";
import { typedTableSpec } from "./table-columns.tsx";
import { seedRowIds, tableRowIdsKey, tableRowIdsOf } from "./table-row-ids.ts";

const schema = BlockNoteSchema.create({
  blockSpecs: { paragraph: defaultBlockSpecs.paragraph, table: typedTableSpec },
});

const text = (value: string) => [{ type: "text" as const, text: value, styles: {} }];

const status: DocumentColumn = {
  type: "option",
  options: [
    { id: "todo01", label: "To do", color: "sky" },
    { id: "done01", label: "Done", color: "water" },
  ],
};

function savedTable(): DocumentBlock {
  const table: DocumentTable = {
    type: "tableContent",
    headerRows: 1,
    columns: [
      { type: "text", header: "Task" },
      { ...status, header: "Status" },
      { type: "date", header: "Due" },
    ],
    rows: [
      { cells: [text("Task"), text("Status"), text("Due")] },
      { cells: [text("Write the brief"), text("To do"), text("2026-12-18")] },
    ],
    rowIds: ["head01", "brief1"],
  };
  return { id: "tasks", type: "table", props: {}, content: table, children: [] } as unknown as DocumentBlock;
}

function editorWith(blocks: DocumentBlock[]) {
  const editor = BlockNoteEditor.create({ schema, tables: { headers: true }, initialContent: toEditorBlocks(blocks) });
  const tiptap = (
    editor as unknown as { _tiptapEditor: { editorState: EditorState; extensionManager: { plugins: Plugin[] } } }
  )._tiptapEditor;
  const structure = tiptap.extensionManager.plugins.filter(
    (plugin) => plugin.spec.key === tableRowIdsKey || plugin.spec.key === tableColumnCellsKey,
  );
  tiptap.editorState = tiptap.editorState.reconfigure({ plugins: structure });
  seedRowIds(editor);
  seedColumnCells(editor);
  return editor;
}

type TestEditor = ReturnType<typeof editorWith>;

const columnTypes = (editor: TestEditor) =>
  tableColumnsOf(editor.prosemirrorState.doc)
    .get("tasks")
    ?.map((column) => column.type);

function savedColumns(editor: TestEditor): DocumentTable["columns"] {
  const doc = editor.prosemirrorState.doc;
  const [table] = fromEditorBlocks(editor.document, tableRowIdsOf(doc), tableColumnsOf(doc));
  return (table?.content as DocumentTable | undefined)?.columns;
}

function tableAt(doc: ProseMirrorNode): { node: ProseMirrorNode; pos: number } {
  let found: { node: ProseMirrorNode; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (!found && node.type.name === "table") found = { node, pos };
    return found === null;
  });
  if (!found) throw new Error("no table");
  return found;
}

describe("table columns on the header cells", () => {
  it("puts the saved columns on the header cells and saves them back with their headers", () => {
    const editor = editorWith([savedTable()]);
    expect(columnTypes(editor)).toEqual(["text", "option", "date"]);
    expect(tableAt(editor.prosemirrorState.doc).node.attrs.columns).toBe("");
    expect(savedColumns(editor)).toEqual([
      { type: "text", header: "Task" },
      { ...status, header: "Status" },
      { type: "date", header: "Due" },
    ]);
  });

  it("changes one column by touching only its own header cell", () => {
    const editor = editorWith([savedTable()]);
    let touched = 0;
    editor.transact((tr) => {
      const columns = tableColumnsOf(tr.doc).get("tasks") ?? [];
      setTableColumns(
        tr,
        "tasks",
        columns.map((column, index) => (index === 2 ? { type: "checkbox" } : column)),
      );
      touched = tr.steps.length;
    });
    expect(touched).toBe(1);
    expect(columnTypes(editor)).toEqual(["text", "option", "checkbox"]);
  });

  it("keeps every column type when the whole table is rewritten", () => {
    const editor = editorWith([savedTable()]);
    const content = editor.getBlock("tasks")?.content as unknown as DocumentTable;
    const rows = content.rows.map((row, index) =>
      index === 1 ? { ...row, cells: [text("Write the brief"), text("Done"), text("2026-12-19")] } : row,
    );
    editor.updateBlock("tasks", { content: { ...content, rows } } as never);
    expect(columnTypes(editor)).toEqual(["text", "option", "date"]);
  });

  it("keeps the other columns where they are when a column is added between them", () => {
    const editor = editorWith([savedTable()]);
    editor.transact((tr) => {
      const { node, pos } = tableAt(tr.doc);
      const map = TableMap.get(node);
      addColumn(tr, { map, tableStart: pos + 1, table: node, left: 0, top: 0, right: 1, bottom: 1 }, 1);
    });
    expect(columnTypes(editor)).toEqual(["text", "text", "option", "date"]);
  });

  it("leaves a change that came from another person as it arrived", () => {
    const editor = editorWith([savedTable()]);
    editor.transact((tr) => {
      const { node, pos } = tableAt(tr.doc);
      node.firstChild?.forEach((_, offset) => tr.setNodeAttribute(pos + 2 + offset, columnAttribute, ""));
      tr.setMeta("y-sync$", { isChangeOrigin: true });
    });
    expect(tableColumnsOf(editor.prosemirrorState.doc).has("tasks")).toBe(false);
  });
});
