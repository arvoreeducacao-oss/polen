import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it } from "vitest";
import { yXmlFragmentToProseMirrorRootNode } from "y-prosemirror";
import * as Y from "yjs";
import type { DocumentBlock, DocumentInline } from "@polen/shared";
import {
  documentBlocksOfRoom,
  documentRoomFragmentName,
  patchDocumentRoom,
  writeDocumentBlocksToRoom,
} from "@polen/shared/document-room";
import { roomStateOf } from "./document-room.ts";
import { documentSchema } from "./document-schema.ts";

const text = (value: string, styles: Record<string, string | boolean> = {}): DocumentInline => ({
  type: "text",
  text: value,
  styles,
});
const cell = (value: string) => ({ type: "tableCell", content: [text(value)] });

const schema = BlockNoteEditor.create({ schema: documentSchema, tables: { headers: true } }).pmSchema;

function withoutRowIds(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(withoutRowIds);
  if (!node || typeof node !== "object") return node;
  const entries = Object.entries(node).map(([key, value]) => {
    if (key === "attrs" && value && typeof value === "object" && "rowId" in value) {
      return [key, { ...value, rowId: null }];
    }
    return [key, withoutRowIds(value)];
  });
  return Object.fromEntries(entries);
}

function editorDocOf(doc: Y.Doc, keepRowIds: boolean): unknown {
  const json = yXmlFragmentToProseMirrorRootNode(doc.getXmlFragment(documentRoomFragmentName), schema).toJSON();
  return keepRowIds ? json : withoutRowIds(json);
}

function expectWrittenLikeEditor(input: unknown[], keepRowIds = true): void {
  const blocks = input as DocumentBlock[];
  const byEditor = new Y.Doc();
  Y.applyUpdate(byEditor, roomStateOf(blocks));
  const written = new Y.Doc();
  writeDocumentBlocksToRoom(written, blocks);
  expect(editorDocOf(written, keepRowIds)).toEqual(editorDocOf(byEditor, keepRowIds));
  expect(documentBlocksOfRoom(written)).toEqual(documentBlocksOfRoom(byEditor));
}

describe("writing blocks into a document room the way the editor writes them", () => {
  it("writes headings, nested paragraphs, lists, styles, links, line breaks and code", () => {
    expectWrittenLikeEditor([
      { id: "head01", type: "heading", props: { level: 2 }, content: [text("Launch plan")], children: [] },
      {
        id: "intro1",
        type: "paragraph",
        props: { textColor: "red" },
        content: [
          text("Ask "),
          text("Ada", { bold: true, textColor: "blue" }),
          text(" on the "),
          {
            type: "link",
            href: "https://northwind.example.com/launch",
            content: [text("launch page", { italic: true })],
          },
          text(" first.\nThen Bruno."),
        ],
        children: [{ id: "child1", type: "paragraph", props: {}, content: [text("Nested note")], children: [] }],
      },
      { id: "list01", type: "bulletListItem", props: {}, content: [text("Book the room")], children: [] },
      { id: "check1", type: "checkListItem", props: { checked: true }, content: [text("Brief written")], children: [] },
      { id: "toggle", type: "toggleListItem", props: {}, content: [text("Details")], children: [] },
      { id: "quote1", type: "quote", props: {}, content: [text("Keep it short")], children: [] },
      {
        id: "code01",
        type: "codeBlock",
        props: { language: "ts" },
        content: [text("const a = 1;\nconst b = 2;")],
        children: [],
      },
      { id: "line01", type: "divider", props: {}, children: [] },
      { id: "img001", type: "image", props: { url: "moss-file:file_launch01", caption: "Venue" }, children: [] },
      { id: "empty1", type: "paragraph", props: {}, content: [], children: [] },
    ]);
  });

  it("writes a mention as an inline node", () => {
    expectWrittenLikeEditor([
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

  it("writes a typed table with row ids, column types, options and a line break in a cell", () => {
    expectWrittenLikeEditor([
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
                cell("Write the brief\\nand the agenda".replace("\\n", "\n")),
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

  it("writes widths, a header column, merged and colored cells of a plain table", () => {
    expectWrittenLikeEditor(
      [
        {
          id: "wide01",
          type: "table",
          props: { textColor: "red" },
          children: [],
          content: {
            type: "tableContent",
            headerCols: 1,
            columnWidths: [120, null],
            rows: [
              {
                cells: [
                  { type: "tableCell", content: [text("North")], props: { colspan: 2, backgroundColor: "blue" } },
                ],
              },
              { cells: [cell("South"), cell("12")] },
            ],
          },
        },
      ],
      false,
    );
  });

  it("replaces what the room held before", () => {
    const doc = new Y.Doc();
    writeDocumentBlocksToRoom(doc, [
      { id: "old001", type: "paragraph", props: {}, content: [text("Old")], children: [] },
    ]);
    writeDocumentBlocksToRoom(doc, [
      { id: "new001", type: "paragraph", props: {}, content: [text("New")], children: [] },
    ]);
    expect(documentBlocksOfRoom(doc).map((block) => block.id)).toEqual(["new001"]);
  });
});

type Row = { cells: unknown[] };

const tasksTable = (rows: Row[], rowIds: string[], status: unknown = { type: "text", header: "Owner" }) =>
  ({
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
        status,
      ],
      rowIds,
      rows,
    },
  }) as unknown as DocumentBlock;

const header: Row = { cells: [cell("Task"), cell("Status"), cell("Owner")] };
const todo = { type: "tableCell", content: [text("To do", { option: "sky:todo01" })] };
const briefRow = (owner: string): Row => ({ cells: [cell("Write the brief"), todo, cell(owner)] });
const roomRow = (owner: string): Row => ({ cells: [cell("Book the room"), cell(""), cell(owner)] });

function sharedRoom(blocks: unknown[]): { model: Y.Doc; person: Y.Doc } {
  const state = roomStateOf(blocks as DocumentBlock[]);
  const model = new Y.Doc();
  const person = new Y.Doc();
  Y.applyUpdate(model, state);
  Y.applyUpdate(person, state);
  return { model, person };
}

function exchange(model: Y.Doc, person: Y.Doc): void {
  const fromModel = Y.encodeStateAsUpdate(model, Y.encodeStateVector(person));
  const fromPerson = Y.encodeStateAsUpdate(person, Y.encodeStateVector(model));
  Y.applyUpdate(person, fromModel);
  Y.applyUpdate(model, fromPerson);
}

function expectRoomHolds(doc: Y.Doc, expected: unknown[]): void {
  const byEditor = new Y.Doc();
  Y.applyUpdate(byEditor, roomStateOf(expected as DocumentBlock[]));
  expect(editorDocOf(doc, true)).toEqual(editorDocOf(byEditor, true));
}

describe("patching a document room with only what changed", () => {
  it("changes one cell while another person changes another cell of the same table", () => {
    const start = [tasksTable([header, briefRow(""), roomRow("")], ["head01", "brief1", "room01"])];
    const { model, person } = sharedRoom(start);
    patchDocumentRoom(person, [tasksTable([header, briefRow(""), roomRow("Bruno")], ["head01", "brief1", "room01"])]);
    const patch = patchDocumentRoom(model, [
      tasksTable([header, briefRow("Ada"), roomRow("")], ["head01", "brief1", "room01"]),
    ]);
    exchange(model, person);
    expect(patch).toEqual({ blocks: 0, cells: 1 });
    const expected = [tasksTable([header, briefRow("Ada"), roomRow("Bruno")], ["head01", "brief1", "room01"])];
    expectRoomHolds(model, expected);
    expectRoomHolds(person, expected);
  });

  it("adds a row while another person changes a cell of another row", () => {
    const start = [tasksTable([header, briefRow("")], ["head01", "brief1"])];
    const { model, person } = sharedRoom(start);
    patchDocumentRoom(person, [tasksTable([header, briefRow("Bruno")], ["head01", "brief1"])]);
    const patch = patchDocumentRoom(model, [
      tasksTable([header, briefRow(""), roomRow("Ada")], ["head01", "brief1", "room01"]),
    ]);
    exchange(model, person);
    expect(patch).toEqual({ blocks: 0, cells: 3 });
    expectRoomHolds(model, [tasksTable([header, briefRow("Bruno"), roomRow("Ada")], ["head01", "brief1", "room01"])]);
  });

  it("removes a row and keeps the edits of another person in the others", () => {
    const start = [tasksTable([header, briefRow(""), roomRow("")], ["head01", "brief1", "room01"])];
    const { model, person } = sharedRoom(start);
    patchDocumentRoom(person, [tasksTable([header, briefRow("Bruno"), roomRow("")], ["head01", "brief1", "room01"])]);
    patchDocumentRoom(model, [tasksTable([header, briefRow("")], ["head01", "brief1"])]);
    exchange(model, person);
    expectRoomHolds(person, [tasksTable([header, briefRow("Bruno")], ["head01", "brief1"])]);
  });

  it("rewrites the table when rows that stay change order", () => {
    const start = [tasksTable([header, briefRow("Ada"), roomRow("Bruno")], ["head01", "brief1", "room01"])];
    const { model } = sharedRoom(start);
    const sorted = [tasksTable([header, roomRow("Bruno"), briefRow("Ada")], ["head01", "room01", "brief1"])];
    patchDocumentRoom(model, sorted);
    expectRoomHolds(model, sorted);
  });

  it("changes a column type on the header cell and the cells that change with it", () => {
    const start = [tasksTable([header, briefRow("no")], ["head01", "brief1"])];
    const { model } = sharedRoom(start);
    const checked = tasksTable([header, { cells: [cell("Write the brief"), todo, cell("☐")] }], ["head01", "brief1"], {
      type: "checkbox",
      header: "Owner",
    });
    patchDocumentRoom(model, [checked]);
    expectRoomHolds(model, [checked]);
  });

  it("rewrites one paragraph, inserts and removes blocks, and leaves another person's paragraph alone", () => {
    const paragraph = (id: string, words: string, children: DocumentBlock[] = []): DocumentBlock => ({
      id,
      type: "paragraph",
      props: {},
      content: [text(words)],
      children,
    });
    const start = [paragraph("intro1", "Launch notes"), paragraph("venue1", "Venue"), paragraph("budget", "Budget")];
    const { model, person } = sharedRoom(start);
    patchDocumentRoom(person, [
      paragraph("intro1", "Launch notes"),
      paragraph("venue1", "Venue: the harbor hall"),
      paragraph("budget", "Budget"),
    ]);
    const patch = patchDocumentRoom(model, [
      paragraph("intro1", "Launch notes for Northwind", [paragraph("child1", "Owner: Ada")]),
      paragraph("venue1", "Venue"),
      paragraph("agenda", "Agenda"),
    ]);
    exchange(model, person);
    expect(patch).toEqual({ blocks: 4, cells: 0 });
    expectRoomHolds(person, [
      paragraph("intro1", "Launch notes for Northwind", [paragraph("child1", "Owner: Ada")]),
      paragraph("venue1", "Venue: the harbor hall"),
      paragraph("agenda", "Agenda"),
    ]);
  });

  it("changes nothing when the blocks are the same", () => {
    const start = [tasksTable([header, briefRow("Ada")], ["head01", "brief1"])];
    const { model } = sharedRoom(start);
    const before = Y.encodeStateVector(model);
    expect(patchDocumentRoom(model, documentBlocksOfRoom(model))).toEqual({ blocks: 0, cells: 0 });
    expect(Y.encodeStateVector(model)).toEqual(before);
  });
});
