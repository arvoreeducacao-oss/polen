import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { cellAddress } from "../spreadsheet/address.ts";
import { maxImportedCells } from "../spreadsheet/office-files.ts";
import { Workbook } from "../spreadsheet/workbook.ts";
import {
  insertLiveLines,
  insertShownLines,
  liveCellEdits,
  readLiveCells,
  writeLiveCells,
  liveRoomSnapshot,
  liveSheetLines,
  liveRoomState,
  readLiveRoom,
  removeLiveLines,
  removeShownLines,
  writeLiveRoom,
  writeLiveRoomChange,
  type LiveRoomSnapshot,
} from "./live-room.ts";

function projection(): Workbook {
  return Workbook.parse({
    schemaVersion: 1,
    sheets: [
      {
        id: "sheet-1",
        name: "Projection",
        cells: {
          A1: { value: "State", style: { bold: true } },
          B1: { value: "Schools", style: { bold: true } },
          A2: { value: "Ohio" },
          B2: { value: 276 },
          A3: { value: "Iowa" },
          B3: { value: 131 },
          A4: { value: "Utah" },
          B4: { value: 142 },
          A5: { value: "Total" },
          B5: { formula: "=SUM(B2:B4)" },
          C2: { formula: "=B2/$B$5" },
          C3: { formula: "=B3/$B$5" },
          D2: { formula: '=IF(B2>100,"A1:B2 is text",LOG10(B2))' },
          D3: { formula: "=SUM(B:B)-SUM(2:2)" },
          D4: { formula: "='Sales plan'!C3*Assumptions!$A$1" },
          E1: { value: "Target", style: { fill: "#FFF3BF", numberFormat: "0%" } },
        },
        columns: { A: { width: 180 }, C: { hidden: true } },
        rows: { "1": { height: 32 } },
        merges: ["E1:F1"],
        frozen: { rows: 1, columns: 1 },
      },
      {
        id: "sheet-2",
        name: "Sales plan",
        cells: { C3: { value: 0.4 }, A1: { formula: "=Projection!B5" } },
      },
      { id: "sheet-3", name: "Assumptions", cells: { A1: { value: 2 } } },
    ],
  });
}

function sheetOf(doc: Y.Doc, id = "sheet-1") {
  const room = readLiveRoom(doc);
  const workbook = Workbook.parse(room?.content);
  const sheet = workbook.sheets.find((candidate) => candidate.id === id);
  if (!sheet) throw new Error(`no sheet ${id}`);
  return sheet;
}

function twins(workbook: Workbook): [Y.Doc, Y.Doc] {
  const state = liveRoomState("spreadsheet", workbook);
  return [0, 1].map(() => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, state);
    return doc;
  }) as [Y.Doc, Y.Doc];
}

function sync(left: Y.Doc, right: Y.Doc): void {
  Y.applyUpdate(right, Y.encodeStateAsUpdate(left, Y.encodeStateVector(right)));
  Y.applyUpdate(left, Y.encodeStateAsUpdate(right, Y.encodeStateVector(left)));
}

function edit(doc: Y.Doc, change: (workbook: Workbook) => void): void {
  const workbook = structuredClone(Workbook.parse(readLiveRoom(doc)?.content));
  change(workbook);
  writeLiveRoom(doc, "spreadsheet", workbook);
}

function snapshotOf(doc: Y.Doc): LiveRoomSnapshot {
  const snapshot = liveRoomSnapshot(doc);
  if (!snapshot) throw new Error("no live room");
  return snapshot;
}

function staleEdit(doc: Y.Doc, shown: LiveRoomSnapshot, change: (workbook: Workbook) => void): void {
  const workbook = structuredClone(Workbook.parse(shown.content));
  change(workbook);
  writeLiveRoomChange(doc, shown, workbook);
}

describe("spreadsheet in a live room", () => {
  it("brings a workbook back exactly as it went in, formulas and all", () => {
    const workbook = projection();
    const doc = new Y.Doc();
    Y.applyUpdate(doc, liveRoomState("spreadsheet", workbook));
    expect(Workbook.parse(readLiveRoom(doc)?.content)).toEqual(workbook);
  });

  it("takes a sheet with as many cells as an imported file can have", () => {
    const columns = 10;
    const cells: Workbook["sheets"][number]["cells"] = {};
    for (let row = 0; row < maxImportedCells / columns; row++)
      for (let column = 0; column < columns; column++) cells[cellAddress({ row, column })] = { value: row + column };
    const workbook: Workbook = { schemaVersion: 1, sheets: [{ id: "sheet-1", name: "Imported", cells }] };
    const doc = new Y.Doc();
    Y.applyUpdate(doc, liveRoomState("spreadsheet", workbook));
    const sheet = sheetOf(doc);
    expect(Object.keys(sheet.cells)).toHaveLength(maxImportedCells);
    expect(sheet.cells.J20000).toEqual({ value: 19_999 + 9 });
  }, 30_000);

  it("takes a sheet as large as an imported file with a formula on every row", () => {
    const columns = 10;
    const cells: Workbook["sheets"][number]["cells"] = {};
    for (let row = 0; row < maxImportedCells / columns; row++) {
      for (let column = 0; column < columns - 1; column++) cells[cellAddress({ row, column })] = { value: column };
      cells[cellAddress({ row, column: columns - 1 })] = { formula: `=SUM(A${row + 1}:I${row + 1})` };
    }
    const workbook: Workbook = { schemaVersion: 1, sheets: [{ id: "sheet-1", name: "Imported", cells }] };
    const doc = new Y.Doc();
    Y.applyUpdate(doc, liveRoomState("spreadsheet", workbook));
    expect(sheetOf(doc).cells.J20000).toEqual({ formula: "=SUM(A20000:I20000)" });
  }, 10_000);

  it("moves cells and the formulas that point at them when someone inserts a row above", () => {
    const [ada, grace] = twins(projection());
    insertLiveLines(ada, "sheet-1", "rows", 3, 1);
    edit(grace, (workbook) => {
      workbook.sheets[0]!.cells.B4 = { value: 150 };
    });
    sync(ada, grace);
    const sheet = sheetOf(grace);
    expect(sheet.cells.A5).toEqual({ value: "Utah" });
    expect(sheet.cells.B5).toEqual({ value: 150 });
    expect(sheet.cells.B6).toEqual({ formula: "=SUM(B2:B5)" });
    expect(sheet.cells.C2).toEqual({ formula: "=B2/$B$6" });
    expect(sheet.cells.A4).toBeUndefined();
    expect(sheet.frozen).toEqual({ rows: 1, columns: 1 });
    expect(sheetOf(grace, "sheet-2").cells.A1).toEqual({ formula: "=Projection!B6" });
    expect(Workbook.parse(readLiveRoom(ada)?.content)).toEqual(Workbook.parse(readLiveRoom(grace)?.content));
  });

  it("keeps the rows both people inserted at the same time and what each typed in them", () => {
    const [ada, grace] = twins(projection());
    insertLiveLines(ada, "sheet-1", "rows", 2, 1);
    edit(ada, (workbook) => {
      workbook.sheets[0]!.cells.A3 = { value: "Idaho" };
    });
    insertLiveLines(grace, "sheet-1", "rows", 4, 1);
    edit(grace, (workbook) => {
      workbook.sheets[0]!.cells.A5 = { value: "Maine" };
    });
    sync(ada, grace);
    const sheet = sheetOf(ada);
    expect([2, 3, 4, 5, 6, 7].map((row) => sheet.cells[`A${row}`]?.value)).toEqual([
      "Ohio",
      "Idaho",
      "Iowa",
      "Utah",
      "Maine",
      "Total",
    ]);
    expect(sheet.cells.B7).toEqual({ formula: "=SUM(B2:B5)" });
  });

  it("shrinks a range and breaks a single reference when their rows are removed", () => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, liveRoomState("spreadsheet", projection()));
    removeLiveLines(doc, "sheet-1", "rows", 3, 1);
    let sheet = sheetOf(doc);
    expect(sheet.cells.A4).toEqual({ value: "Total" });
    expect(sheet.cells.B4).toEqual({ formula: "=SUM(B2:B3)" });
    expect(sheet.cells.C3).toEqual({ formula: "=B3/$B$4" });
    removeLiveLines(doc, "sheet-1", "rows", 2, 1);
    sheet = sheetOf(doc);
    expect(sheet.cells.B3).toEqual({ formula: "=SUM(B2:B2)" });
    expect(sheet.cells.D2).toEqual({ formula: '=IF(B2>100,"A1:B2 is text",LOG10(B2))' });
    removeLiveLines(doc, "sheet-1", "rows", 1, 1);
    sheet = sheetOf(doc);
    expect(sheet.cells.A2).toEqual({ value: "Total" });
    expect(sheet.cells.B2).toEqual({ formula: "=SUM(#REF!)" });
  });

  it("moves column letters in formulas when someone inserts a column", () => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, liveRoomState("spreadsheet", projection()));
    insertLiveLines(doc, "sheet-1", "columns", 1, 1);
    const sheet = sheetOf(doc);
    expect(sheet.cells.C2).toEqual({ value: 276 });
    expect(sheet.cells.D2).toEqual({ formula: "=C2/$C$5" });
    expect(sheet.cells.E3).toEqual({ formula: "=SUM(C:C)-SUM(2:2)" });
    expect(sheet.columns).toEqual({ A: { width: 180 }, D: { hidden: true } });
    expect(sheet.merges).toEqual(["F1:G1"]);
    expect(sheetOf(doc, "sheet-2").cells.A1).toEqual({ formula: "=Projection!C5" });
  });

  it("puts cells typed below the last row by two people at once in the rows they meant", () => {
    const [ada, grace] = twins(projection());
    edit(ada, (workbook) => {
      workbook.sheets[0]!.cells.A8 = { value: "Notes" };
    });
    edit(grace, (workbook) => {
      workbook.sheets[0]!.cells.A6 = { value: "Source" };
    });
    sync(ada, grace);
    const sheet = sheetOf(ada);
    expect(sheet.cells.A6).toEqual({ value: "Source" });
    expect(sheet.cells.A8).toEqual({ value: "Notes" });
    expect(sheet.cells.A7).toBeUndefined();
  });

  it("keeps a formula that already has the room's own markers as plain text", () => {
    const workbook = projection();
    workbook.sheets[0]!.cells.F5 = { formula: '=""&B2' };
    const doc = new Y.Doc();
    Y.applyUpdate(doc, liveRoomState("spreadsheet", workbook));
    insertLiveLines(doc, "sheet-1", "rows", 0, 1);
    expect(sheetOf(doc).cells.F6).toEqual({ formula: '=""&B2' });
  });

  it("puts a cell typed on a screen that has not seen a new row yet into the row it was typed in", () => {
    const [ada, grace] = twins(projection());
    const shown = snapshotOf(grace);
    insertLiveLines(ada, "sheet-1", "rows", 1, 1);
    sync(ada, grace);
    staleEdit(grace, shown, (workbook) => {
      workbook.sheets[0]!.cells.C4 = { value: "check" };
    });
    sync(ada, grace);
    const sheet = sheetOf(ada);
    expect(sheet.cells.A5).toEqual({ value: "Utah" });
    expect(sheet.cells.C5).toEqual({ value: "check" });
    expect(sheet.cells.C4).toEqual({ formula: "=B4/$B$6" });
    expect(sheet.cells.B6).toEqual({ formula: "=SUM(B3:B5)" });
  });

  it("keeps a cell someone else changed when a screen that has not seen it writes its own", () => {
    const [ada, grace] = twins(projection());
    const shown = snapshotOf(grace);
    edit(ada, (workbook) => {
      workbook.sheets[0]!.cells.B2 = { value: 300 };
    });
    sync(ada, grace);
    staleEdit(grace, shown, (workbook) => {
      workbook.sheets[0]!.cells.B3 = { value: 140 };
    });
    sync(ada, grace);
    const sheet = sheetOf(ada);
    expect(sheet.cells.B2).toEqual({ value: 300 });
    expect(sheet.cells.B3).toEqual({ value: 140 });
    expect(Workbook.parse(readLiveRoom(ada)?.content)).toEqual(Workbook.parse(readLiveRoom(grace)?.content));
  });

  it("writes nothing when the screen changed nothing", () => {
    const [ada, grace] = twins(projection());
    const shown = snapshotOf(grace);
    edit(ada, (workbook) => {
      workbook.sheets[0]!.cells.B2 = { value: 300 };
    });
    sync(ada, grace);
    const updates: Uint8Array[] = [];
    grace.on("update", (update: Uint8Array) => updates.push(update));
    writeLiveRoomChange(grace, shown, Workbook.parse(shown.content));
    expect(updates).toHaveLength(0);
    expect(sheetOf(grace).cells.B2).toEqual({ value: 300 });
  });

  it("inserts a row where the screen showed it, even when someone else's new row has not reached the screen", () => {
    const [ada, grace] = twins(projection());
    const shown = snapshotOf(grace);
    insertLiveLines(ada, "sheet-1", "rows", 1, 1);
    sync(ada, grace);
    const withRow = insertShownLines(grace, shown, "sheet-1", "rows", 2, 1);
    expect(liveSheetLines(withRow).get("sheet-1")?.rows).toHaveLength(6);
    expect(Workbook.parse(withRow.content).sheets[0]?.cells.A4).toEqual({ value: "Iowa" });
    staleEdit(grace, withRow, (workbook) => {
      workbook.sheets[0]!.cells.A3 = { value: "Idaho" };
    });
    sync(ada, grace);
    const sheet = sheetOf(ada);
    expect([3, 4, 5, 6, 7].map((row) => sheet.cells[`A${row}`]?.value)).toEqual([
      "Ohio",
      "Idaho",
      "Iowa",
      "Utah",
      "Total",
    ]);
    expect(sheet.cells.B7).toEqual({ formula: "=SUM(B3:B6)" });
  });

  it("removes the row the screen showed, not the one now at that position", () => {
    const [ada, grace] = twins(projection());
    const shown = snapshotOf(grace);
    insertLiveLines(ada, "sheet-1", "rows", 1, 1);
    sync(ada, grace);
    const withoutRow = removeShownLines(grace, shown, "sheet-1", "rows", 2, 1);
    expect(Workbook.parse(withoutRow.content).sheets[0]?.cells.B4).toEqual({ formula: "=SUM(B2:B3)" });
    sync(ada, grace);
    const sheet = sheetOf(ada);
    expect([3, 4, 5].map((row) => sheet.cells[`A${row}`]?.value)).toEqual(["Ohio", "Utah", "Total"]);
    expect(sheet.cells.B5).toEqual({ formula: "=SUM(B3:B4)" });
  });

  it("inserts a row below the last one the screen showed, with the rows in between", () => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, liveRoomState("spreadsheet", projection()));
    const shown = snapshotOf(doc);
    const withRow = insertShownLines(doc, shown, "sheet-1", "rows", 7, 1);
    const rows = liveSheetLines(withRow).get("sheet-1")?.rows ?? [];
    expect(rows).toHaveLength(8);
    expect(rows.slice(5, 7)).toEqual(["r6", "r7"]);
    expect(liveSheetLines(snapshotOf(doc)).get("sheet-1")?.rows).toEqual(rows);
  });
});

describe("spreadsheet cells written and read one at a time", () => {
  function watch(doc: Y.Doc): { edits: () => ReturnType<typeof liveCellEdits> } {
    const events: Y.YEvent<Y.AbstractType<unknown>>[] = [];
    doc.getMap("live-content").observeDeep((batch) => events.push(...batch));
    return { edits: () => liveCellEdits(events.splice(0)) };
  }

  it("writes one cell, formula and all, and the other screen reads only that cell", () => {
    const [ada, grace] = twins(projection());
    const shown = snapshotOf(ada);
    const graceShown = snapshotOf(grace);
    const seen = watch(grace);
    expect(
      writeLiveCells(ada, shown, "sheet-1", [
        { address: "B3", cell: { value: 140 } },
        { address: "C4", cell: { formula: "=B4/$B$5" } },
      ]),
    ).toBe(true);
    expect(Workbook.parse(shown.content).sheets[0]?.cells.B3).toEqual({ value: 140 });
    sync(ada, grace);
    const edits = seen.edits();
    expect(edits).not.toBeNull();
    const read = readLiveCells(grace, graceShown, edits!);
    expect(read).toEqual([
      {
        sheetId: "sheet-1",
        changes: expect.arrayContaining([
          { address: "B3", cell: { value: 140 } },
          { address: "C4", cell: { formula: "=B4/$B$5" } },
        ]),
      },
    ]);
    expect(Workbook.parse(graceShown.content)).toEqual(Workbook.parse(readLiveRoom(grace)?.content));
    expect(sheetOf(grace).cells.C4).toEqual({ formula: "=B4/$B$5" });
  });

  it("keeps the formula pointing at the same cells after someone inserts a row above", () => {
    const [ada, grace] = twins(projection());
    writeLiveCells(ada, snapshotOf(ada), "sheet-1", [{ address: "C4", cell: { formula: "=B4/$B$5" } }]);
    sync(ada, grace);
    insertLiveLines(grace, "sheet-1", "rows", 1, 1);
    sync(ada, grace);
    expect(sheetOf(ada).cells.C5).toEqual({ formula: "=B5/$B$6" });
  });

  it("clears a cell for everyone", () => {
    const [ada, grace] = twins(projection());
    const graceShown = snapshotOf(grace);
    const seen = watch(grace);
    writeLiveCells(ada, snapshotOf(ada), "sheet-1", [{ address: "A2", cell: null }]);
    sync(ada, grace);
    expect(readLiveCells(grace, graceShown, seen.edits()!)).toEqual([
      { sheetId: "sheet-1", changes: [{ address: "A2", cell: null }] },
    ]);
    expect(sheetOf(grace).cells.A2).toBeUndefined();
    expect(Workbook.parse(graceShown.content).sheets[0]?.cells.A2).toBeUndefined();
  });

  it("keeps the cells two people changed at the same time", () => {
    const [ada, grace] = twins(projection());
    writeLiveCells(ada, snapshotOf(ada), "sheet-1", [
      { address: "A1", cell: { value: "Region", style: { bold: true } } },
    ]);
    writeLiveCells(grace, snapshotOf(grace), "sheet-1", [{ address: "B2", cell: { value: 300 } }]);
    sync(ada, grace);
    expect(sheetOf(ada).cells.A1).toEqual({ value: "Region", style: { bold: true } });
    expect(sheetOf(ada).cells.B2).toEqual({ value: 300 });
  });

  it("leaves a cell below the last row, or a formula that reaches past it, to the whole-sheet path", () => {
    const [ada] = twins(projection());
    const shown = snapshotOf(ada);
    expect(writeLiveCells(ada, shown, "sheet-1", [{ address: "A40", cell: { value: 1 } }])).toBe(false);
    expect(writeLiveCells(ada, shown, "sheet-1", [{ address: "A2", cell: { formula: "=SUM(B2:B90)" } }])).toBe(false);
    expect(writeLiveCells(ada, shown, "sheet-9", [{ address: "A2", cell: { value: 1 } }])).toBe(false);
    expect(sheetOf(ada).cells.A2).toEqual({ value: "Ohio" });
  });

  it("sends anything that is not a cell, like a new row, to the whole-sheet path", () => {
    const [ada, grace] = twins(projection());
    const seen = watch(grace);
    insertLiveLines(ada, "sheet-1", "rows", 1, 1);
    sync(ada, grace);
    expect(seen.edits()).toBeNull();
    edit(ada, (workbook) => {
      workbook.sheets[0]!.name = "Plan";
    });
    sync(ada, grace);
    expect(seen.edits()).toBeNull();
  });
});
