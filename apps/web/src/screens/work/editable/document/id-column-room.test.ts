import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { BlockNoteEditor } from "@blocknote/core";
import { updateYFragment, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror";
import type { DocumentBlock, DocumentTable } from "@polen/shared";
import { documentSchema } from "./document-schema.ts";
import { fromEditorBlocks, toEditorBlocks } from "./editor-blocks.ts";
import { seedColumnCells, tableColumnsOf } from "./table-column-cells.ts";
import { seedRowIds, tableRowIdsOf } from "./table-row-ids.ts";
import { alignEditorColumns, onlyRemoteChanges } from "./table-columns.tsx";

const text = (value: string) => [{ type: "text" as const, text: value, styles: {} }];

type Screen = { doc: Y.Doc; fragment: Y.XmlFragment };

function launchItems(): DocumentBlock[] {
  const table: DocumentTable = {
    type: "tableContent",
    headerRows: 1,
    columns: [
      { type: "text", header: "Item" },
      { type: "id", header: "#", next: 3 },
    ],
    rows: [
      { cells: [text("Item"), text("#")] },
      { cells: [text("Margins"), text("1")] },
      { cells: [text("Shared reading"), text("2")] },
      { cells: [text("Northwind visit"), []] },
    ],
  };
  return [{ id: "items", type: "table", props: {}, content: table, children: [] }] as unknown as DocumentBlock[];
}

function editorOf(screen: Screen) {
  const editor = BlockNoteEditor.create({ schema: documentSchema, tables: { headers: true } });
  const root = yXmlFragmentToProseMirrorRootNode(screen.fragment, editor.pmSchema);
  editor.transact((tr) => tr.replaceWith(0, tr.doc.content.size, root.content));
  return editor;
}

function write(screen: Screen, editor: ReturnType<typeof editorOf>): void {
  updateYFragment(screen.doc, screen.fragment, editor.prosemirrorState.doc, { mapping: new Map(), isOMark: new Map() });
}

function sync(first: Screen, second: Screen): void {
  Y.applyUpdate(second.doc, Y.encodeStateAsUpdate(first.doc));
  Y.applyUpdate(first.doc, Y.encodeStateAsUpdate(second.doc));
}

function idsOf(screen: Screen): string[] {
  const editor = editorOf(screen);
  const doc = editor.prosemirrorState.doc;
  const [block] = fromEditorBlocks(editor.document, tableRowIdsOf(doc), tableColumnsOf(doc));
  const table = (block as unknown as { content: DocumentTable }).content;
  return table.rows.map((row) => {
    const cell = row.cells[1] as unknown as { content?: { text?: string }[] } | { text?: string }[];
    return (Array.isArray(cell) ? cell : (cell.content ?? [])).map((inline) => inline.text ?? "").join("");
  });
}

function emptyScreen(): Screen {
  const doc = new Y.Doc();
  return { doc, fragment: doc.getXmlFragment("document") };
}

function twoScreens(): [Screen, Screen] {
  const seed = BlockNoteEditor.create({
    schema: documentSchema,
    tables: { headers: true },
    initialContent: toEditorBlocks(launchItems()),
  });
  seedRowIds(seed);
  seedColumnCells(seed);
  const first = emptyScreen();
  const second = emptyScreen();
  updateYFragment(first.doc, first.fragment, seed.prosemirrorState.doc, { mapping: new Map(), isOMark: new Map() });
  sync(first, second);
  return [first, second];
}

describe("an id column in a shared document", () => {
  it("merges the numbers when every open screen numbers the same new row", () => {
    const [first, second] = twoScreens();
    const firstEditor = editorOf(first);
    const secondEditor = editorOf(second);
    expect(alignEditorColumns(firstEditor)).toBe(true);
    expect(alignEditorColumns(secondEditor)).toBe(true);
    write(first, firstEditor);
    write(second, secondEditor);
    sync(first, second);
    expect(idsOf(first)).toEqual(["#", "1", "2", "33"]);
    const repairedFirst = editorOf(first);
    expect(alignEditorColumns(repairedFirst)).toBe(true);
    write(first, repairedFirst);
    sync(first, second);
    expect(idsOf(first)).toEqual(["#", "1", "2", "3"]);
    expect(idsOf(second)).toEqual(["#", "1", "2", "3"]);
  });

  it("gives the new row one number when only the screen that added it numbers it", () => {
    const [first, second] = twoScreens();
    const firstEditor = editorOf(first);
    expect(alignEditorColumns(firstEditor)).toBe(true);
    write(first, firstEditor);
    sync(first, second);
    expect(idsOf(first)).toEqual(["#", "1", "2", "3"]);
    expect(idsOf(second)).toEqual(["#", "1", "2", "3"]);
  });

  it("treats a change as remote only when every changed block came from another screen", () => {
    const remote = { source: { type: "yjs-remote" } };
    const local = { source: { type: "local" } };
    expect(onlyRemoteChanges([remote, remote])).toBe(true);
    expect(onlyRemoteChanges([remote, local])).toBe(false);
    expect(onlyRemoteChanges([local])).toBe(false);
    expect(onlyRemoteChanges([])).toBe(false);
  });
});
