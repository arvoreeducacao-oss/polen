import { describe, expect, it } from "vitest";
import type { Workbook } from "@polen/shared/spreadsheet";
import { cellBox, type GridView } from "./cell-box.ts";
import { changedCells, maxChangedCells, parseCellTarget, workbookDiffText } from "./changed-cells.ts";

const before: Workbook = {
  schemaVersion: 1,
  sheets: [
    { id: "sheet-1", name: "Sales", cells: { A1: { value: "Region" }, B2: { value: 12000 }, C2: { value: 1 } } },
  ],
};

describe("cells Pólen changed", () => {
  it("lists new, edited and restyled cells by sheet, and leaves the rest out", () => {
    const after: Workbook = {
      schemaVersion: 1,
      sheets: [
        {
          id: "sheet-1",
          name: "Sales",
          cells: {
            A1: { value: "Region", style: { bold: true } },
            B2: { value: 12000 },
            C2: { value: 2 },
            D2: { formula: "=SUM(B2:C2)" },
          },
        },
        { id: "sheet-2", name: "Targets", cells: { A1: { value: "Goal" } } },
      ],
    };
    expect(changedCells(before, after)).toEqual(["sheet-1!A1", "sheet-1!C2", "sheet-1!D2", "sheet-2!A1"]);
  });

  it("stops at a ceiling so a big rewrite does not flood the grid", () => {
    const cells = Object.fromEntries(
      Array.from({ length: maxChangedCells + 50 }, (_, index) => [`A${index + 1}`, { value: index }]),
    );
    const after: Workbook = { schemaVersion: 1, sheets: [{ id: "sheet-1", name: "Sales", cells }] };
    expect(changedCells(before, after)).toHaveLength(maxChangedCells);
  });

  it("writes one line per filled cell, formulas as written, for the changes view", () => {
    const book: Workbook = {
      schemaVersion: 1,
      sheets: [
        {
          id: "sheet-1",
          name: "Sales",
          cells: {
            B2: { value: 12000 },
            A1: { value: "Region" },
            C2: { formula: "=B2*2", value: 24000 },
            D2: { value: "" },
          },
        },
      ],
    };
    expect(workbookDiffText(book)).toBe("Sales!A1  Region\nSales!B2  12000\nSales!C2  =B2*2");
  });

  it("reads a target back", () => {
    expect(parseCellTarget("sheet-1!B3")).toEqual({ sheetId: "sheet-1", address: "B3" });
    expect(parseCellTarget("B3")).toBeNull();
  });
});

describe("where a changed cell shows on screen", () => {
  const view: GridView = {
    headerWidth: 46,
    headerHeight: 20,
    frozenRight: 134,
    frozenBottom: 44,
    frozenRows: 1,
    frozenColumns: 1,
    scrollX: 300,
    scrollY: 500,
    width: 800,
    height: 600,
  };

  it("moves scrolled cells by the scroll and keeps frozen ones in place", () => {
    expect(cellBox({ x: 486, y: 956, width: 88, height: 24 }, { row: 39, column: 5 }, view)).toEqual({
      left: 186,
      top: 456,
      width: 88,
      height: 24,
    });
    expect(cellBox({ x: 46, y: 20, width: 88, height: 24 }, { row: 0, column: 0 }, view)).toEqual({
      left: 46,
      top: 20,
      width: 88,
      height: 24,
    });
  });

  it("cuts the part hidden under the frozen panes and drops cells out of view", () => {
    expect(cellBox({ x: 398, y: 956, width: 88, height: 24 }, { row: 39, column: 4 }, view)).toEqual({
      left: 134,
      top: 456,
      width: 52,
      height: 24,
    });
    expect(cellBox({ x: 134, y: 956, width: 88, height: 24 }, { row: 39, column: 1 }, view)).toBeNull();
    expect(cellBox({ x: 486, y: 5000, width: 88, height: 24 }, { row: 200, column: 5 }, view)).toBeNull();
  });
});
