import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { DocumentContent, type DocumentBlock } from "@polen/shared";
import { documentBlocksOfRoom, documentRoomWidth } from "@polen/shared/document-room";
import { roomStateOf } from "./document-room.ts";
import { documentSchema, type DocumentEditorBlock } from "./document-schema.ts";
import { fromEditorBlocks, toEditorBlocks } from "./editor-blocks.ts";
import { seedColumnCells, tableColumnsOf } from "./table-column-cells.ts";
import { seedRowIds, tableRowIdsOf } from "./table-row-ids.ts";

const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: value, styles });
const cell = (value: string) => ({ type: "tableCell", content: [text(value)] });

function fromEditor(blocks: unknown[]): DocumentBlock[] {
  const editor = BlockNoteEditor.create({
    schema: documentSchema,
    tables: { headers: true },
    initialContent: toEditorBlocks<DocumentEditorBlock>(blocks as DocumentBlock[]),
  });
  seedRowIds(editor);
  seedColumnCells(editor);
  const doc = editor.prosemirrorState.doc;
  return fromEditorBlocks(editor.document, tableRowIdsOf(doc), tableColumnsOf(doc));
}

function fromRoom(blocks: unknown[]): DocumentBlock[] {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, roomStateOf(blocks as DocumentBlock[]));
  return documentBlocksOfRoom(doc);
}

function saved(blocks: DocumentBlock[]): unknown {
  return JSON.parse(JSON.stringify({ schemaVersion: 1, blocks }));
}

function expectSameAsEditor(blocks: unknown[]): void {
  const read = saved(fromRoom(blocks));
  expect(read).toEqual(saved(fromEditor(blocks)));
  expect(DocumentContent.safeParse(read).success).toBe(true);
}

describe("reading a document room the way the editor reads it", () => {
  it("seeds the page width into the room, and leaves it unset when none is given", () => {
    const blocks = [{ id: "intro1", type: "paragraph", props: {}, content: [text("Northwind")], children: [] }];
    const wide = new Y.Doc();
    Y.applyUpdate(wide, roomStateOf(blocks as DocumentBlock[], "wide"));
    expect(documentRoomWidth(wide)).toBe("wide");
    const unset = new Y.Doc();
    Y.applyUpdate(unset, roomStateOf(blocks as DocumentBlock[]));
    expect(documentRoomWidth(unset)).toBeNull();
  });

  it("reads headings, nested paragraphs, lists, styles and links", () => {
    expectSameAsEditor([
      { id: "head01", type: "heading", props: { level: 2 }, content: [text("Launch plan")], children: [] },
      {
        id: "intro1",
        type: "paragraph",
        props: { textColor: "red" },
        content: [
          text("Ask "),
          text("Ada", { bold: true, italic: true }),
          text(" on the "),
          {
            type: "link",
            href: "https://northwind.example.com/launch",
            content: [text("launch page", { bold: true })],
          },
          text(" first.\nThen Bruno."),
        ],
        children: [{ id: "child1", type: "paragraph", props: {}, content: [text("Nested note")], children: [] }],
      },
      { id: "list01", type: "bulletListItem", props: {}, content: [text("Book the room")], children: [] },
      { id: "num001", type: "numberedListItem", props: {}, content: [text("Send invites")], children: [] },
      { id: "check1", type: "checkListItem", props: { checked: true }, content: [text("Brief written")], children: [] },
      { id: "quote1", type: "quote", props: {}, content: [text("Keep it short")], children: [] },
      { id: "code01", type: "codeBlock", props: { language: "ts" }, content: [text("const a = 1;")], children: [] },
      { id: "line01", type: "divider", props: {}, children: [] },
      { id: "empty1", type: "paragraph", props: {}, content: [], children: [] },
    ]);
  });

  it("reads a mention as the editor stores it", () => {
    expectSameAsEditor([
      {
        id: "intro1",
        type: "paragraph",
        props: {},
        content: [
          text("Ask "),
          { type: "mention", props: { personId: "person_ada0001", name: "Ada", variant: "person" } },
          text(" today"),
        ],
        children: [],
      },
    ]);
  });

  it("reads a typed table with its row ids, columns, options and checkboxes", () => {
    expectSameAsEditor([
      {
        id: "tasks1",
        type: "table",
        props: {},
        children: [],
        content: {
          type: "tableContent",
          headerRows: 1,
          columns: [
            { type: "text", header: "Task" },
            { type: "option", header: "Status", options: [{ id: "todo01", label: "To do", color: "sky" }] },
            { type: "checkbox", header: "Ready" },
          ],
          rowIds: ["head01", "brief1", "room01"],
          rows: [
            { cells: [cell("Task"), cell("Status"), cell("Ready")] },
            {
              cells: [
                cell("Write the brief"),
                { type: "tableCell", content: [text("To do", { option: "sky:todo01" })] },
                cell("☐"),
              ],
            },
            { cells: [cell("Book the room"), cell(""), cell("☑")] },
          ],
        },
      },
    ]);
  });

  it("reads a plain table without inventing columns or row ids", () => {
    expectSameAsEditor([
      {
        id: "plain1",
        type: "table",
        props: {},
        children: [],
        content: {
          type: "tableContent",
          rows: [{ cells: [cell("North"), cell("12")] }, { cells: [cell("South"), cell("9")] }],
        },
      },
    ]);
  });

  it("reads an empty room as no blocks", () => {
    expect(documentBlocksOfRoom(new Y.Doc())).toEqual([]);
  });
});
