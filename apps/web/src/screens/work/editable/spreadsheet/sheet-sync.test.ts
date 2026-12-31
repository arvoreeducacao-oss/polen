import { describe, expect, it } from "vitest";
import { workbookToUniver, type Workbook } from "@polen/shared/spreadsheet";
import { layoutSteps, lineSteps, type SheetLines } from "./sheet-sync.ts";

const options = { id: "book", name: "book", locale: "enUS", appVersion: "1.4.0" };
const defaults = { columnWidth: 88 };

function budget(extra: Partial<Workbook["sheets"][number]> = {}): Workbook {
  return {
    schemaVersion: 1,
    sheets: [
      {
        id: "sheet-1",
        name: "Budget",
        columns: { A: { width: 180 } },
        frozen: { rows: 1, columns: 0 },
        cells: { A1: { value: "Item" } },
        ...extra,
      },
    ],
  };
}

function lines(rows: string[], columns: string[] = ["c1", "c2"]): Map<string, SheetLines> {
  return new Map([["sheet-1", { rows, columns }]]);
}

describe("lineSteps", () => {
  it("removes and inserts the rows someone else removed and inserted, so cells move instead of being rewritten", () => {
    expect(lineSteps(lines(["r1", "r2", "r3", "r4", "r5"]), lines(["r1", "r_new", "r2", "r3", "r5"]))).toEqual([
      { type: "remove", axis: "rows", sheetId: "sheet-1", start: 3, end: 3 },
      { type: "insert", axis: "rows", sheetId: "sheet-1", start: 1, end: 1 },
    ]);
  });

  it("removes runs from the bottom up and inserts them from the top down", () => {
    const steps = lineSteps(
      lines(["r1", "r2", "r3", "r4", "r5", "r6"]),
      lines(["r_a", "r_b", "r1", "r4", "r_c", "r6"]),
    );
    expect(steps).toEqual([
      { type: "remove", axis: "rows", sheetId: "sheet-1", start: 4, end: 4 },
      { type: "remove", axis: "rows", sheetId: "sheet-1", start: 1, end: 2 },
      { type: "insert", axis: "rows", sheetId: "sheet-1", start: 0, end: 1 },
      { type: "insert", axis: "rows", sheetId: "sheet-1", start: 4, end: 4 },
    ]);
  });

  it("does nothing for rows added below the last one, and asks for a reload when rows moved", () => {
    expect(lineSteps(lines(["r1", "r2"]), lines(["r1", "r2", "r3", "r4"], ["c1", "c2", "c3"]))).toEqual([]);
    expect(lineSteps(lines(["r1", "r2", "r3"]), lines(["r2", "r1", "r3"]))).toBeNull();
  });
});

describe("layoutSteps", () => {
  it("changes widths, hidden columns, merges, frozen panes and names in place", () => {
    const current = workbookToUniver(budget(), options);
    const next = workbookToUniver(
      budget({
        name: "Plan",
        columns: { A: { width: 200 }, B: { width: 200 }, D: { hidden: true } },
        merges: ["A1:B1"],
        frozen: { rows: 2, columns: 1 },
      }),
      options,
    );
    expect(layoutSteps(current, next, defaults)).toEqual([
      { type: "rename", sheetId: "sheet-1", name: "Plan", oldName: "Budget" },
      { type: "size", axis: "columns", sheetId: "sheet-1", size: 200, start: 0, end: 1 },
      { type: "hide", axis: "columns", sheetId: "sheet-1", start: 3, end: 3 },
      { type: "merge", sheetId: "sheet-1", ranges: [{ startRow: 0, endRow: 0, startColumn: 0, endColumn: 1 }] },
      { type: "freeze", sheetId: "sheet-1", freeze: { xSplit: 1, ySplit: 2, startRow: 2, startColumn: 1 } },
    ]);
  });

  it("puts a width someone removed back to the default and undoes a merge", () => {
    const current = workbookToUniver(budget({ merges: ["A1:B1"] }), options);
    const next = workbookToUniver(budget({ columns: {} }), options);
    expect(layoutSteps(current, next, defaults)).toEqual([
      { type: "size", axis: "columns", sheetId: "sheet-1", size: 88, start: 0, end: 0 },
      { type: "unmerge", sheetId: "sheet-1", ranges: [{ startRow: 0, endRow: 0, startColumn: 0, endColumn: 1 }] },
    ]);
  });

  it("sets a row height someone chose and lets the row fit its text again when the height is removed", () => {
    const fitted = workbookToUniver(budget(), options);
    const chosen = workbookToUniver(budget({ rows: { "2": { height: 24 }, "3": { height: 24 } } }), options);
    expect(layoutSteps(fitted, chosen, defaults)).toEqual([
      { type: "size", axis: "rows", sheetId: "sheet-1", size: 24, start: 1, end: 2 },
    ]);
    expect(layoutSteps(chosen, fitted, defaults)).toEqual([{ type: "fit", sheetId: "sheet-1", start: 1, end: 2 }]);
  });

  it("grows the grid for cells written past its end and asks for a reload when sheets change", () => {
    const current = workbookToUniver(budget(), options);
    const far = workbookToUniver(budget({ cells: { A1: { value: "Item" }, A1500: { value: 1 } } }), options);
    expect(layoutSteps(current, far, defaults)).toEqual([
      { type: "count", axis: "rows", sheetId: "sheet-1", count: 1600 },
    ]);
    const twoSheets = budget();
    twoSheets.sheets.push({ id: "sheet-2", name: "Notes", cells: {} });
    expect(layoutSteps(current, workbookToUniver(twoSheets, options), defaults)).toBeNull();
    expect(layoutSteps(current, current, defaults)).toEqual([]);
  });
});
