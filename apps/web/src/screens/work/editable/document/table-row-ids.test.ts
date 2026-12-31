import { describe, expect, it } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs } from "@blocknote/core";
import type { DocumentBlock, DocumentTable } from "@polen/shared";
import { fromEditorBlocks, toEditorBlocks } from "./editor-blocks.ts";
import { typedTableSpec } from "./table-columns.tsx";
import type { Plugin, EditorState } from "@tiptap/pm/state";
import { placeRowIds, rowIdAttribute, seedRowIds, tableRowIdsKey, tableRowIdsOf } from "./table-row-ids.ts";

const schema = BlockNoteSchema.create({
  blockSpecs: { paragraph: defaultBlockSpecs.paragraph, table: typedTableSpec },
});

const text = (value: string) => [{ type: "text" as const, text: value, styles: {} }];

function savedTable(rows: string[][], rowIds: string[]): DocumentBlock {
  const table: DocumentTable = {
    type: "tableContent",
    headerRows: 1,
    columns: [{ type: "text" }, { type: "option", options: [{ id: "todo01", label: "To do", color: "sky" }] }],
    rows: rows.map((cells) => ({ cells: cells.map(text) })),
    rowIds,
  };
  return { id: "tasks", type: "table", props: {}, content: table, children: [] } as unknown as DocumentBlock;
}

function editorWith(blocks: DocumentBlock[]) {
  const editor = BlockNoteEditor.create({ schema, tables: { headers: true }, initialContent: toEditorBlocks(blocks) });
  const tiptap = (
    editor as unknown as { _tiptapEditor: { editorState: EditorState; extensionManager: { plugins: Plugin[] } } }
  )._tiptapEditor;
  const rowIdPlugins = tiptap.extensionManager.plugins.filter((plugin) => plugin.spec.key === tableRowIdsKey);
  tiptap.editorState = tiptap.editorState.reconfigure({ plugins: rowIdPlugins });
  seedRowIds(editor);
  return editor;
}

const rowIdsOf = (editor: ReturnType<typeof editorWith>) => tableRowIdsOf(editor.prosemirrorState.doc).get("tasks");

function savedRowIds(editor: ReturnType<typeof editorWith>): string[] | undefined {
  const [table] = fromEditorBlocks(editor.document, tableRowIdsOf(editor.prosemirrorState.doc));
  return (table?.content as DocumentTable | undefined)?.rowIds;
}

function tableContent(editor: ReturnType<typeof editorWith>): DocumentTable {
  return editor.getBlock("tasks")?.content as unknown as DocumentTable;
}

const saved = () =>
  savedTable(
    [
      ["Task", "Status"],
      ["Write the brief", "To do"],
      ["Book the room", "To do"],
    ],
    ["head01", "brief1", "room01"],
  );

describe("placeRowIds", () => {
  it("keeps the id of a row whose text changed in place", () => {
    const previous = [
      { id: "head01", signature: "Task" },
      { id: "brief1", signature: "Write the brief" },
    ];
    const current = [
      { id: null, signature: "Task" },
      { id: null, signature: "Write the final brief" },
    ];
    expect(placeRowIds(previous, current)).toEqual(["head01", "brief1"]);
  });

  it("gives a fresh id to an inserted row and keeps the rows around it", () => {
    const previous = [
      { id: "head01", signature: "Task" },
      { id: "brief1", signature: "Write the brief" },
    ];
    const current = [
      { id: null, signature: "Task" },
      { id: null, signature: "Order lunch" },
      { id: null, signature: "Write the brief" },
    ];
    const placed = placeRowIds(previous, current);
    expect(placed[0]).toBe("head01");
    expect(placed[2]).toBe("brief1");
    expect(placed[1]).not.toMatch(/^(head01|brief1)$/);
  });

  it("keeps the first of two rows that share an id and renews the other", () => {
    const current = [
      { id: "brief1", signature: "Write the brief" },
      { id: "brief1", signature: "Write the brief" },
    ];
    const placed = placeRowIds([], current);
    expect(placed[0]).toBe("brief1");
    expect(placed[1]).not.toBe("brief1");
  });
});

function plainTable(rows: string[][]): DocumentBlock {
  const table: DocumentTable = {
    type: "tableContent",
    headerRows: 1,
    rows: rows.map((cells) => ({ cells: cells.map(text) })),
  };
  return { id: "tasks", type: "table", props: {}, content: table, children: [] } as unknown as DocumentBlock;
}

describe("table row ids in the editor", () => {
  it("numbers the rows of a plain table saved without ids by position and saves them", () => {
    const editor = editorWith([
      plainTable([
        ["Term", "Choice"],
        ["Product name", "Northwind"],
      ]),
    ]);
    expect(rowIdsOf(editor)).toEqual(["r00000", "r00001"]);
    expect(savedRowIds(editor)).toEqual(["r00000", "r00001"]);
  });

  it("puts the saved ids on the rows and saves them back unchanged", () => {
    const editor = editorWith([saved()]);
    expect(rowIdsOf(editor)).toEqual(["head01", "brief1", "room01"]);
    expect(savedRowIds(editor)).toEqual(["head01", "brief1", "room01"]);
  });

  it("keeps every id when a whole-table rewrite changes one cell", () => {
    const editor = editorWith([saved()]);
    const table = tableContent(editor);
    const rows = table.rows.map((row, index) =>
      index === 2 ? { ...row, cells: [text("Book the big room"), text("To do")] } : row,
    );
    editor.updateBlock("tasks", { content: { ...table, rows } } as never);
    expect(rowIdsOf(editor)).toEqual(["head01", "brief1", "room01"]);
  });

  it("gives an inserted row its own id and keeps the others", () => {
    const editor = editorWith([saved()]);
    const table = tableContent(editor);
    const rows = [...table.rows.slice(0, 2), { cells: [text("Order lunch"), text("To do")] }, ...table.rows.slice(2)];
    editor.updateBlock("tasks", { content: { ...table, rows } } as never);
    const ids = rowIdsOf(editor) ?? [];
    expect(ids).toHaveLength(4);
    expect([ids[0], ids[1], ids[3]]).toEqual(["head01", "brief1", "room01"]);
    expect(new Set(ids).size).toBe(4);
  });

  it("takes the ids of a newer saved version over the ones on screen", () => {
    const editor = editorWith([saved()]);
    const newer = savedTable(
      [
        ["Task", "Status"],
        ["Order lunch", "To do"],
        ["Write the brief", "To do"],
        ["Book the room", "To do"],
      ],
      ["head01", "lunch1", "brief1", "room01"],
    );
    editor.replaceBlocks(editor.document, toEditorBlocks([newer]));
    expect(rowIdsOf(editor)).toEqual(["head01", "lunch1", "brief1", "room01"]);
    expect(savedRowIds(editor)).toEqual(["head01", "lunch1", "brief1", "room01"]);
  });

  it("leaves a change that came from another person as it arrived", () => {
    const editor = editorWith([saved()]);
    const state = editor.prosemirrorState;
    let rowPos = -1;
    state.doc.descendants((node, pos) => {
      if (rowPos < 0 && node.type.name === "tableRow" && node.attrs[rowIdAttribute] === "room01") rowPos = pos;
      return rowPos < 0;
    });
    editor.transact((tr) => {
      tr.setNodeAttribute(rowPos, rowIdAttribute, null).setMeta("y-sync$", { isChangeOrigin: true });
    });
    expect(tableRowIdsOf(editor.prosemirrorState.doc).get("tasks")).toBeUndefined();
  });
});
