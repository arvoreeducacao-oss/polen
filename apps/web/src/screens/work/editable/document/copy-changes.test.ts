import { describe, expect, it } from "vitest";
import type { DocumentBlock, DocumentTable } from "@polen/shared";
import { compareCopy, copyOperations } from "./copy-changes.ts";

const text = (value: string) => [{ type: "text" as const, text: value, styles: {} }];

function tasks(cells: Record<string, [string, string]>, extra: DocumentBlock[] = []): DocumentBlock[] {
  const ids = Object.keys(cells);
  const table: DocumentTable = {
    type: "tableContent",
    headerRows: 1,
    columns: [
      { type: "text", header: "Task" },
      { type: "text", header: "Owner" },
    ],
    rows: [
      { cells: [text("Task"), text("Owner")] },
      ...ids.map((id) => ({ cells: (cells[id] ?? ["", ""]).map((value) => text(value)) })),
    ],
    rowIds: ["head01", ...ids],
  };
  return [
    { id: "intro", type: "paragraph", props: {}, content: text("Launch tasks for Northwind"), children: [] },
    { id: "tasks", type: "table", props: {}, content: table, children: [] },
    ...extra,
  ] as unknown as DocumentBlock[];
}

const base = tasks({ brief1: ["Write the brief", ""], room01: ["Book the room", ""] });

describe("comparing a copy with the live document", () => {
  it("lists only the cells the copy changed that the document does not have yet", () => {
    const copy = tasks({ brief1: ["Write the brief", "Caio"], room01: ["Book the room", ""] });
    const now = tasks({ brief1: ["Write the brief", ""], room01: ["Book the room", "Lia"] });
    const { mine, later } = compareCopy(base, copy, now);
    expect(mine).toEqual([
      expect.objectContaining({
        kind: "cell",
        rowId: "brief1",
        column: 1,
        rowLabel: "Write the brief",
        columnLabel: "Owner",
      }),
    ]);
    expect(mine[0]).toMatchObject({ copy: text("Caio"), now: text("") });
    expect(later).toEqual([expect.objectContaining({ rowId: "room01", column: 1, now: text("Lia"), copy: text("") })]);
  });

  it("drops a change the document already has", () => {
    const copy = tasks({ brief1: ["Write the brief", "Caio"], room01: ["Book the room", ""] });
    expect(compareCopy(base, copy, copy).mine).toEqual([]);
  });

  it("sees a paragraph and a new row written only in the copy, the row as one change", () => {
    const note = { id: "note01", type: "paragraph", props: {}, content: text("Budget: 2k"), children: [] };
    const copy = tasks(
      { brief1: ["Write the brief", ""], room01: ["Book the room", ""], lunch1: ["Order lunch", "Ada"] },
      [note as unknown as DocumentBlock],
    );
    const { mine } = compareCopy(base, copy, base);
    expect(mine.map((change) => (change.kind === "block" ? change.blockId : change.rowId))).toEqual([
      "lunch1",
      "note01",
    ]);
    expect(mine[0]).toMatchObject({ kind: "row", rowLabel: "Order lunch", columnLabels: ["Task", "Owner"], now: null });
  });

  it("reads a checkbox the editor marked and the saved file did not as the same value", () => {
    const checkbox = (cells: [string, string][], styled: boolean): DocumentBlock[] =>
      [
        {
          id: "list",
          type: "table",
          props: {},
          children: [],
          content: {
            type: "tableContent",
            headerRows: 1,
            columns: [
              { type: "text", header: "Task" },
              { type: "checkbox", header: "Ready" },
            ],
            rowIds: ["head01", ...cells.map((_cell, index) => `row00${index}`)],
            rows: [
              { cells: [text("Task"), text("Ready")] },
              ...cells.map(([task, mark]) => ({
                cells: [
                  text(task),
                  styled ? [{ type: "text", text: mark, styles: { check: mark === "☑" ? "1" : "0" } }] : text(mark),
                ],
              })),
            ],
          },
        },
      ] as unknown as DocumentBlock[];
    const saved = checkbox([["Write the brief", "☐"]], false);
    const edited = checkbox([["Write the brief", "☐"]], true);
    expect(compareCopy(saved, saved, edited)).toEqual({ mine: [], later: [] });
  });
});

describe("changes the editor's defaults do not make", () => {
  it("treats a paragraph and a row the editor stored with default colors as already in the document", () => {
    const note = { id: "note01", type: "paragraph", props: {}, content: text("Budget: 2k"), children: [] };
    const copy = tasks(
      { brief1: ["Write the brief", "Caio"], room01: ["Book the room", ""], lunch1: ["Order lunch", "Ada"] },
      [note as unknown as DocumentBlock],
    );
    const fromEditor = JSON.parse(JSON.stringify(copy)) as DocumentBlock[];
    const editorNote = fromEditor[2] as unknown as { props: Record<string, string> };
    editorNote.props = { textColor: "default", backgroundColor: "default", textAlignment: "left" };
    const editorTable = fromEditor[1]?.content as DocumentTable;
    editorTable.rows[3] = {
      cells: (editorTable.rows[3]?.cells ?? []).map((cell) => ({
        type: "tableCell",
        props: { textColor: "default", backgroundColor: "default", textAlignment: "left" },
        content: [...(Array.isArray(cell) ? cell : cell.content), { type: "text", text: "", styles: {} }],
      })),
    } as DocumentTable["rows"][number];
    expect(compareCopy(base, copy, fromEditor)).toEqual({ mine: [], later: [] });
  });
});

describe("bringing a copy into the live document", () => {
  it("removes a row the copy deleted and keeps the rows others changed", () => {
    const copy = tasks({ brief1: ["Write the brief", ""] });
    const now = tasks({ brief1: ["Write the brief", "Lia"], room01: ["Book the room", ""] });
    const { mine } = compareCopy(base, copy, now);
    expect(mine).toEqual([
      expect.objectContaining({ kind: "row", rowId: "room01", rowLabel: "Book the room", copy: null }),
    ]);
    const table = copyOperations(now, copy, mine).update[0]?.content as DocumentTable;
    expect(table.rowIds).toEqual(["head01", "brief1"]);
    expect(table.rows[1]?.cells[1]).toEqual(text("Lia"));
  });

  it("drops a row deletion the document already has", () => {
    const copy = tasks({ brief1: ["Write the brief", ""] });
    expect(compareCopy(base, copy, copy).mine).toEqual([]);
  });

  it("writes only the copy's cells and keeps what others changed in the same table", () => {
    const copy = tasks({ brief1: ["Write the brief", "Caio"], room01: ["Book the room", ""] });
    const now = tasks({ brief1: ["Write the brief", "Lia"], room01: ["Book the room", "Bruno"] });
    const { mine } = compareCopy(base, copy, now);
    const operations = copyOperations(now, copy, mine);
    expect(operations.insert).toEqual([]);
    expect(operations.remove).toEqual([]);
    const table = operations.update[0]?.content as DocumentTable;
    expect(table.rowIds).toEqual(["head01", "brief1", "room01"]);
    expect(table.rows[1]?.cells[1]).toEqual(text("Caio"));
    expect(table.rows[2]?.cells[1]).toEqual(text("Bruno"));
  });

  it("adds a row and a paragraph that only the copy has, after the block they followed", () => {
    const note = { id: "note01", type: "paragraph", props: {}, content: text("Budget: 2k"), children: [] };
    const copy = tasks(
      { brief1: ["Write the brief", ""], room01: ["Book the room", ""], lunch1: ["Order lunch", "Ada"] },
      [note as unknown as DocumentBlock],
    );
    const operations = copyOperations(base, copy, compareCopy(base, copy, base).mine);
    const table = operations.update[0]?.content as DocumentTable;
    expect(table.rowIds).toEqual(["head01", "brief1", "room01", "lunch1"]);
    expect(table.rows[3]?.cells).toEqual([text("Order lunch"), text("Ada")]);
    expect(operations.insert).toEqual([{ after: "tasks", block: note }]);
  });
});
