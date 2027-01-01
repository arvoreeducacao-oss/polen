import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it } from "vitest";
import type { DocumentBlock, DocumentTable } from "@polen/shared";
import { documentSchema } from "./document-schema.ts";
import { toEditorBlocks } from "./editor-blocks.ts";
import { findInDocument, sameHiddenRows, type HiddenRows } from "./find-text.ts";
import { seedColumnCells } from "./table-column-cells.ts";

const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: value, styles });
const paragraph = (id: string, ...content: unknown[]) => ({ id, type: "paragraph", props: {}, content, children: [] });
const asStored = (value: string) => value;

const tasks: DocumentTable = {
  type: "tableContent",
  headerRows: 1,
  columns: [
    { type: "text", header: "Task" },
    { type: "option", options: [{ id: "draft1", label: "Draft", color: "sky" }], header: "Status" },
    { type: "date", header: "Due" },
    { type: "checkbox", header: "Done" },
    { type: "id", header: "ID", next: 30 },
  ],
  rows: [
    { cells: [[text("Task")], [text("Status")], [text("Due")], [text("Done")], [text("ID")]] },
    {
      cells: [
        [text("Draft the plan")],
        [text("Draft")],
        [text("2026-12-18", { date: "2026-12-18" })],
        [text("1", { check: "1" })],
        [text("18")],
      ],
    },
    { cells: [[text("Send the draft")], [], [], [], [text("19")]] },
  ],
} as DocumentTable;

const table = { id: "tasks", type: "table", props: {}, content: tasks, children: [] };

function docOf(...blocks: unknown[]) {
  const editor = BlockNoteEditor.create({
    schema: documentSchema,
    tables: { headers: true },
    initialContent: toEditorBlocks(blocks as DocumentBlock[]),
  });
  seedColumnCells(editor);
  return editor.prosemirrorState.doc;
}

function search(
  doc: ReturnType<typeof docOf>,
  wanted: string,
  {
    matchCase = false,
    dateText = asStored,
    hidden,
  }: { matchCase?: boolean; dateText?: typeof asStored; hidden?: HiddenRows } = {},
) {
  const { found, outOfSight } = findInDocument(doc, { text: wanted, matchCase }, dateText, hidden);
  return {
    outOfSight,
    found: found.map(({ from, to, blockId, kept }) => ({ text: doc.textBetween(from, to), blockId, kept })),
  };
}

describe("finding words in a document", () => {
  it("finds every result in order, in any case, and across bold and links", () => {
    const doc = docOf(
      paragraph("one", text("The pla"), text("n of the PLAN", { bold: true })),
      paragraph("two", text("No results here")),
      paragraph("three", text("planning")),
    );
    expect(search(doc, "plan").found).toEqual([
      { text: "plan", blockId: "one", kept: false },
      { text: "PLAN", blockId: "one", kept: false },
      { text: "plan", blockId: "three", kept: false },
    ]);
    expect(search(doc, "PLAN", { matchCase: true }).found).toEqual([{ text: "PLAN", blockId: "one", kept: false }]);
  });

  it("finds accented words typed without accents, and only the accent that was typed", () => {
    const doc = docOf(paragraph("one", text("Café, cafe and CAFÉ, naïve façade")));
    const words = (wanted: string, matchCase = false) => search(doc, wanted, { matchCase }).found.map((it) => it.text);
    expect(words("cafe")).toEqual(["Café", "cafe", "CAFÉ"]);
    expect(words("café")).toEqual(["Café", "CAFÉ"]);
    expect(words("cafe\u0301")).toEqual(["Café", "CAFÉ"]);
    expect(words("cafe", true)).toEqual(["cafe"]);
    expect(words("naive facade")).toEqual(["naïve façade"]);
  });

  it("finds a letter and its accent written apart, and takes both", () => {
    const doc = docOf(
      paragraph("one", text("A cafe\u0301 menu, "), text("the cafe\u0301", { bold: true }), text(" menu")),
    );
    const words = (wanted: string) => search(doc, wanted).found.map((it) => it.text);
    expect(words("cafe")).toEqual(["cafe\u0301", "cafe\u0301"]);
    expect(words("caf\u00e9 menu")).toEqual(["cafe\u0301 menu", "cafe\u0301 menu"]);
    expect(words("menu")).toEqual(["menu", "menu"]);
    expect(words("\u0301")).toEqual([]);
  });

  it("finds nothing for an empty search or across two paragraphs", () => {
    const doc = docOf(paragraph("one", text("north")), paragraph("two", text("wind")));
    expect(search(doc, "").found).toEqual([]);
    expect(search(doc, "northwind").found).toEqual([]);
  });

  it("keeps the right place after letters that grow in lower case", () => {
    const doc = docOf(paragraph("one", text("İİ Plan")));
    expect(search(doc, "plan").found).toEqual([{ text: "Plan", blockId: "one", kept: false }]);
  });

  it("finds a mentioned person and keeps the mention", () => {
    const mention = { type: "mention", props: { personId: "p1", name: "Ana Lima", variant: "" } };
    const doc = docOf(paragraph("one", text("Ask "), mention, text(" about Ana")));
    const { found } = findInDocument(doc, { text: "ana", matchCase: false }, asStored);
    expect(found.map(({ kept, to, from }) => ({ kept, size: to - from }))).toEqual([
      { kept: true, size: 1 },
      { kept: false, size: 3 },
    ]);
  });

  it("finds table cells and keeps options, dates and IDs as they are", () => {
    const doc = docOf(table);
    expect(search(doc, "draft").found).toEqual([
      { text: "Draft", blockId: "tasks", kept: false },
      { text: "Draft", blockId: "tasks", kept: true },
      { text: "draft", blockId: "tasks", kept: false },
    ]);
    expect(search(doc, "19").found).toEqual([{ text: "19", blockId: "tasks", kept: true }]);
  });

  it("finds a date the way the cell shows it, and never the hidden text of a checkbox", () => {
    const doc = docOf(table);
    const dateText = (value: string) => value.split("-").reverse().join("/");
    expect(search(doc, "18/12", { dateText }).found).toEqual([{ text: "2026-12-18", blockId: "tasks", kept: true }]);
    expect(search(doc, "2026-12", { dateText }).found).toEqual([]);
    expect(search(doc, "1", { dateText }).found.map((each) => each.text)).toEqual(["2026-12-18", "1", "1"]);
  });

  it("counts what is in hidden table rows apart", () => {
    const hidden = new Map([["tasks", new Set([2])]]);
    const { found, outOfSight } = search(docOf(table), "draft", { hidden });
    expect(found).toHaveLength(2);
    expect(outOfSight).toBe(1);
  });
});

describe("the hidden rows", () => {
  it("are the same only when every table hides the same rows", () => {
    const rows = (...hidden: number[]) => new Map([["tasks", new Set(hidden)]]);
    expect(sameHiddenRows(rows(1, 2), rows(2, 1))).toBe(true);
    expect(sameHiddenRows(rows(1), rows(2))).toBe(false);
    expect(sameHiddenRows(rows(1), new Map())).toBe(false);
  });
});
