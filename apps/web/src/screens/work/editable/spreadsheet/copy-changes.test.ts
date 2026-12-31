import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  insertShownLines,
  liveRoomSnapshot,
  readLiveRoom,
  removeShownLines,
  writeLiveRoom,
  writeLiveRoomChange,
  type LiveRoomSnapshot,
} from "@polen/shared/live-room";
import { cellAddress, parseCell, Workbook, type Cell, type Sheet } from "@polen/shared/spreadsheet";
import { alignLines, bringSheetCopy, compareSheetCopy } from "./copy-changes.ts";

type Value = string | number | null;

function cellsOf(rows: readonly Value[][]): Record<string, Cell> {
  const cells: Record<string, Cell> = {};
  rows.forEach((row, rowAt) =>
    row.forEach((value, column) => {
      if (value === null) return;
      cells[cellAddress({ row: rowAt, column })] =
        typeof value === "string" && value.startsWith("=") ? { formula: value } : { value };
    }),
  );
  return cells;
}

function workbook(rows: readonly Value[][], extra: Sheet[] = []): Workbook {
  return Workbook.parse({
    schemaVersion: 1,
    sheets: [{ id: "sheet-1", name: "Projection", cells: cellsOf(rows) }, ...extra],
  });
}

const states: Value[][] = [
  ["State", "Schools"],
  ["Ohio", 276],
  ["Iowa", 131],
  ["Utah", 142],
];

function roomOf(base: Workbook): Y.Doc {
  const doc = new Y.Doc();
  writeLiveRoom(doc, "spreadsheet", base);
  return doc;
}

function shown(doc: Y.Doc): LiveRoomSnapshot {
  const snapshot = liveRoomSnapshot(doc);
  if (!snapshot) throw new Error("no room");
  return snapshot;
}

function editRoom(doc: Y.Doc, change: (content: Workbook) => Workbook): void {
  const snapshot = shown(doc);
  writeLiveRoomChange(doc, snapshot, change(Workbook.parse(structuredClone(snapshot.content))));
}

function setCells(content: Workbook, cells: Record<string, Cell>, sheetId = "sheet-1"): Workbook {
  return {
    ...content,
    sheets: content.sheets.map((sheet) =>
      sheet.id === sheetId ? { ...sheet, cells: { ...sheet.cells, ...cells } } : sheet,
    ),
  };
}

function gridOf(doc: Y.Doc, sheetId = "sheet-1"): Value[][] {
  const content = Workbook.parse(readLiveRoom(doc)?.content);
  const sheet = content.sheets.find((item) => item.id === sheetId);
  const grid: Value[][] = [];
  for (const [address, cell] of Object.entries(sheet?.cells ?? {})) {
    const at = parseCell(address);
    if (!at) continue;
    while (grid.length <= at.row) grid.push([]);
    const row = grid[at.row] ?? [];
    while (row.length <= at.column) row.push(null);
    const value = cell.formula ?? cell.value;
    row[at.column] = typeof value === "boolean" ? String(value) : (value ?? null);
  }
  return grid;
}

function insertRoomRow(doc: Y.Doc, at: number, values: Value[]): void {
  insertShownLines(doc, shown(doc), "sheet-1", "rows", at, 1);
  editRoom(doc, (content) =>
    setCells(
      content,
      Object.fromEntries(
        values.flatMap((value, column) => (value === null ? [] : [[cellAddress({ row: at, column }), { value }]])),
      ),
    ),
  );
}

describe("spreadsheet copies with changes the live room does not have", () => {
  it("brings a cell into the row it moved to after someone inserted a row above it", () => {
    const base = workbook(states);
    const doc = roomOf(base);
    insertRoomRow(doc, 1, ["Texas", 300]);
    const copy = workbook([
      ["State", "Schools"],
      ["Ohio", 276],
      ["Iowa", 140],
      ["Utah", 142],
    ]);

    const comparison = compareSheetCopy(base, copy, shown(doc));
    expect(comparison.mine).toEqual([
      expect.objectContaining({
        kind: "cell",
        row: { label: "Iowa", number: 3 },
        column: { label: "Schools", number: 2 },
        copy: "140",
        now: "131",
      }),
    ]);
    expect(comparison.later).toEqual([
      expect.objectContaining({ kind: "row", name: { label: "Texas", number: 2 }, copy: null }),
    ]);

    expect(bringSheetCopy(doc, base, copy)).toBe(true);
    expect(gridOf(doc)).toEqual([
      ["State", "Schools"],
      ["Texas", 300],
      ["Ohio", 276],
      ["Iowa", 140],
      ["Utah", 142],
    ]);
    expect(compareSheetCopy(base, copy, shown(doc)).mine).toEqual([]);
  });

  it("adds the rows and columns the copy added, next to the lines they followed", () => {
    const base = workbook(states);
    const doc = roomOf(base);
    const copy = workbook([
      ["State", "Schools", "Region"],
      ["Ohio", 276, "Midwest"],
      ["Kansas", 99, "Plains"],
      ["Iowa", 131, "Midwest"],
      ["Utah", 142, "West"],
    ]);

    const { mine } = compareSheetCopy(base, copy, shown(doc));
    expect(mine).toEqual([
      expect.objectContaining({
        kind: "row",
        name: { label: "Kansas", number: 3 },
        copy: [
          { key: "State", text: "Kansas" },
          { key: "Schools", text: "99" },
          { key: "Region", text: "Plains" },
        ],
        now: null,
      }),
      expect.objectContaining({ kind: "column", name: { label: "Region", number: 3 }, now: null }),
    ]);

    expect(bringSheetCopy(doc, base, copy)).toBe(true);
    expect(gridOf(doc)).toEqual([
      ["State", "Schools", "Region"],
      ["Ohio", 276, "Midwest"],
      ["Kansas", 99, "Plains"],
      ["Iowa", 131, "Midwest"],
      ["Utah", 142, "West"],
    ]);
  });

  it("keeps the value from the copy when the room changed the same cell", () => {
    const base = workbook(states);
    const doc = roomOf(base);
    editRoom(doc, (content) => setCells(content, { B2: { value: 280 } }));
    const copy = workbook([
      ["State", "Schools"],
      ["Ohio", 290],
      ["Iowa", 131],
      ["Utah", 142],
    ]);

    const comparison = compareSheetCopy(base, copy, shown(doc));
    expect(comparison.mine).toEqual([expect.objectContaining({ kind: "cell", copy: "290", now: "280" })]);
    expect(comparison.later).toEqual([]);

    bringSheetCopy(doc, base, copy);
    expect(gridOf(doc)[1]).toEqual(["Ohio", 290]);
  });

  it("shows what others changed later without bringing it back", () => {
    const base = workbook(states);
    const doc = roomOf(base);
    editRoom(doc, (content) => setCells(content, { B4: { value: 150 } }));
    const copy = workbook([
      ["State", "Schools"],
      ["Ohio", 300],
      ["Iowa", 131],
      ["Utah", 142],
    ]);

    const comparison = compareSheetCopy(base, copy, shown(doc));
    expect(comparison.later).toEqual([
      expect.objectContaining({ kind: "cell", row: { label: "Utah", number: 4 }, copy: "142", now: "150" }),
    ]);

    bringSheetCopy(doc, base, copy);
    expect(gridOf(doc)).toEqual([
      ["State", "Schools"],
      ["Ohio", 300],
      ["Iowa", 131],
      ["Utah", 150],
    ]);
  });

  it("leaves out a change whose row was deleted in the room, and brings the rest", () => {
    const base = workbook(states);
    const doc = roomOf(base);
    removeShownLines(doc, shown(doc), "sheet-1", "rows", 3, 1);
    const copy = workbook([
      ["State", "Schools"],
      ["Ohio", 280],
      ["Iowa", 131],
      ["Utah", 150],
    ]);

    const { mine } = compareSheetCopy(base, copy, shown(doc));
    expect(mine).toEqual([
      expect.objectContaining({ kind: "cell", row: { label: "Ohio", number: 2 }, copy: "280", now: "276" }),
      expect.objectContaining({ kind: "cell", row: { label: "Utah", number: 4 }, copy: "150", now: null }),
    ]);

    bringSheetCopy(doc, base, copy);
    expect(gridOf(doc)).toEqual([
      ["State", "Schools"],
      ["Ohio", 280],
      ["Iowa", 131],
    ]);
  });

  it("removes a row the copy deleted", () => {
    const base = workbook(states);
    const doc = roomOf(base);
    const copy = workbook([
      ["State", "Schools"],
      ["Ohio", 276],
      ["Utah", 142],
    ]);

    const { mine } = compareSheetCopy(base, copy, shown(doc));
    expect(mine).toEqual([
      expect.objectContaining({
        kind: "row",
        name: { label: "Iowa", number: 3 },
        copy: null,
        now: [
          { key: "State", text: "Iowa" },
          { key: "Schools", text: "131" },
        ],
      }),
    ]);

    bringSheetCopy(doc, base, copy);
    expect(gridOf(doc)).toEqual([
      ["State", "Schools"],
      ["Ohio", 276],
      ["Utah", 142],
    ]);
  });

  it("points a formula from the copy at the rows it meant in the room", () => {
    const base = workbook([...states, ["Total", "=SUM(B2:B4)"]]);
    const doc = roomOf(base);
    insertRoomRow(doc, 1, ["Texas", 300]);
    const copy = workbook([...states, ["Total", "=AVERAGE(B2:B4)"]]);

    expect(compareSheetCopy(base, copy, shown(doc)).mine).toEqual([
      expect.objectContaining({ kind: "cell", copy: "=AVERAGE(B2:B4)", now: "=SUM(B3:B5)" }),
    ]);

    bringSheetCopy(doc, base, copy);
    expect(gridOf(doc)[5]).toEqual(["Total", "=AVERAGE(B3:B5)"]);
  });

  it("brings a sheet the copy added, under a free name", () => {
    const base = workbook(states);
    const doc = roomOf(base);
    editRoom(doc, (content) => ({
      ...content,
      sheets: [...content.sheets, { id: "sheet-3", name: "Notes", cells: { A1: { value: "Theirs" } } }],
    }));
    const copy = workbook(states, [{ id: "sheet-2", name: "Notes", cells: { A1: { value: "Check totals" } } }]);

    expect(compareSheetCopy(base, copy, shown(doc)).mine).toEqual([
      { kind: "sheet", sheetId: "sheet-2", name: "Notes", copy: [{ key: "A1", text: "Check totals" }], now: null },
    ]);

    bringSheetCopy(doc, base, copy);
    const content = Workbook.parse(readLiveRoom(doc)?.content);
    expect(content.sheets.map((sheet) => sheet.name)).toEqual(["Projection", "Notes", "Notes (2)"]);
    expect(gridOf(doc, "sheet-2")).toEqual([["Check totals"]]);
  });

  it("keeps the notice when a sheet the copy added does not fit in the spreadsheet", () => {
    const full = Array.from({ length: 49 }, (_, index) => ({ id: `room-${index}`, name: `Room ${index}`, cells: {} }));
    const base = workbook(states);
    const doc = roomOf(workbook(states, full));
    const copy = workbook(
      [
        ["State", "Schools"],
        ["Ohio", 280],
        ["Iowa", 131],
        ["Utah", 142],
      ],
      [{ id: "sheet-2", name: "Notes", cells: { A1: { value: "Check totals" } } }],
    );

    expect(bringSheetCopy(doc, base, copy)).toBe(false);
    expect(gridOf(doc)[1]).toEqual(["Ohio", 280]);
    expect(compareSheetCopy(base, copy, shown(doc)).mine).toEqual([expect.objectContaining({ kind: "sheet" })]);
  });

  it("compares a sheet with a few cells far apart without filling the space between them", () => {
    const base = workbook([["State", "Schools"]], []);
    const far = {
      ...base,
      sheets: [{ ...base.sheets[0]!, cells: { ...base.sheets[0]!.cells, XFD20000: { value: "end" } } }],
    };
    const doc = roomOf(far);
    const copy = {
      ...far,
      sheets: [{ ...far.sheets[0]!, cells: { ...far.sheets[0]!.cells, B1: { value: "Teachers" } } }],
    };

    expect(compareSheetCopy(far, copy, shown(doc)).mine).toEqual([
      expect.objectContaining({ kind: "cell", copy: "Teachers", now: "Schools" }),
    ]);
  });

  it("finds nothing to bring when the room already has the copy", () => {
    const base = workbook(states);
    const copy = workbook([
      ["State", "Schools"],
      ["Ohio", 280],
      ["Iowa", 131],
      ["Utah", 142],
    ]);
    const doc = roomOf(copy);

    expect(compareSheetCopy(base, copy, shown(doc)).mine).toEqual([]);
  });
});

describe("lining up rows between two versions", () => {
  it("pairs an edited last row and leaves the appended row new", () => {
    expect(
      alignLines(
        [
          ["Ohio", "276"],
          ["Iowa", "131"],
        ],
        [
          ["Ohio", "276"],
          ["Iowa", "140"],
          ["Utah", "142"],
        ],
      ),
    ).toEqual([0, 1]);
  });

  it("keeps a moved block of rows apart from the rows around it", () => {
    expect(alignLines([["a"], ["b"], ["c"], ["d"]], [["a"], ["x"], ["y"], ["b"], ["c"], ["d"]])).toEqual([0, 3, 4, 5]);
  });
});
