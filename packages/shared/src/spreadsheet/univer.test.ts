import { describe, expect, it } from "vitest";
import { workbookFromUniver, workbookToUniver, type UniverWorkbook } from "./univer.ts";
import type { Workbook } from "./workbook.ts";

const forecast: Workbook = {
  schemaVersion: 1,
  sheets: [
    {
      id: "sheet-1",
      name: "By region",
      cells: {
        A1: { value: "Seats by region", style: { bold: true, fill: "#F4F6F4" } },
        B1: { value: "Q1", style: { bold: true, align: "right" } },
        A2: { value: "Iberia" },
        B2: { value: 7100, style: { numberFormat: "#,##0" } },
        A3: { value: "Total", style: { italic: true, underline: true, strikethrough: true, color: "#1D6F42" } },
        B3: { formula: "=SUM(B2:B2)", value: 7100, style: { wrap: true } },
        B4: {
          value: 7100,
          style: {
            borders: { top: { style: "thin", color: "#16191A" }, bottom: { style: "double", color: "#2E6A47" } },
          },
        },
        C1: { value: false },
      },
      columns: { A: { width: 150 }, D: { hidden: true } },
      rows: { "2": { height: 30 } },
      merges: ["A5:C6"],
      frozen: { rows: 1, columns: 1 },
    },
    { id: "sheet-2", name: "Assumptions", cells: { B1: { value: 0.35 } } },
  ],
};

const options = { id: "unit", name: "Seat forecast", locale: "enUS", appVersion: "1.4.0" };

describe("workbookToUniver", () => {
  it("writes cells, styles, sizes, merges and frozen panes in the editor's shape", () => {
    const snapshot = workbookToUniver(forecast, options);
    expect(snapshot.sheetOrder).toEqual(["sheet-1", "sheet-2"]);
    const sheet = snapshot.sheets["sheet-1"]!;
    expect(sheet.cellData?.[0]?.[0]).toEqual({ v: "Seats by region", t: 1, s: { bl: 1, bg: { rgb: "#F4F6F4" } } });
    expect(sheet.cellData?.[2]?.[1]).toEqual({ v: 7100, t: 2, f: "=SUM(B2:B2)", s: { tb: 3 } });
    expect(sheet.cellData?.[0]?.[2]).toEqual({ v: false, t: 3 });
    expect(sheet.columnData).toEqual({ 0: { w: 150 }, 3: { hd: 1 } });
    expect(sheet.rowData).toEqual({ 1: { h: 30, ia: 0 } });
    expect(sheet.mergeData).toEqual([{ startRow: 4, endRow: 5, startColumn: 0, endColumn: 2 }]);
    expect(sheet.freeze).toEqual({ xSplit: 1, ySplit: 1, startRow: 1, startColumn: 1 });
    expect(sheet.rowCount).toBeGreaterThanOrEqual(1_000);
  });
});

describe("cell borders", () => {
  it("writes each side with Univer's line codes", () => {
    const sheet = workbookToUniver(forecast, options).sheets["sheet-1"]!;
    expect(sheet.cellData?.[3]?.[1]?.s).toEqual({
      bd: { t: { s: 1, cl: { rgb: "#16191A" } }, b: { s: 7, cl: { rgb: "#2E6A47" } } },
    });
  });

  it("reads the line styles Pólen keeps and maps the rest to the closest one", () => {
    const snapshot: UniverWorkbook = {
      ...options,
      styles: {},
      sheetOrder: ["s"],
      sheets: {
        s: {
          name: "Lines",
          cellData: {
            0: {
              0: {
                v: 1,
                t: 2,
                s: { bd: { t: { s: 13, cl: { rgb: "rgb(0, 0, 0)" } }, r: { s: 2 }, b: { s: 9 }, l: { s: 0 } } },
              },
            },
          },
        },
      },
    };
    const result = workbookFromUniver(snapshot);
    expect(result.ok && result.workbook.sheets[0]?.cells.A1?.style).toEqual({
      borders: {
        top: { style: "thick", color: "#000000" },
        right: { style: "thin", color: "#000000" },
        bottom: { style: "dashed", color: "#000000" },
      },
    });
  });
});

describe("workbookFromUniver", () => {
  it("round-trips the model", () => {
    expect(workbookFromUniver(workbookToUniver(forecast, options))).toEqual({ ok: true, workbook: forecast });
  });

  it("reads shared styles, rich text, booleans stored as numbers and colors in other notations", () => {
    const snapshot: UniverWorkbook = {
      ...options,
      styles: { bold: { bl: 1, cl: { rgb: "rgb(29, 111, 66)" }, bg: { rgb: "#abc" } } },
      sheetOrder: ["s"],
      sheets: {
        s: {
          name: "Data",
          cellData: {
            0: {
              0: { s: "bold", v: "Region" },
              1: { p: { body: { dataStream: "Two words\r\n" } } },
              2: { v: 1, t: 3 },
              3: { v: "42", t: 2 },
            },
          },
        },
      },
    };
    const result = workbookFromUniver(snapshot);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.workbook.sheets[0]!.cells).toEqual({
      A1: { value: "Region", style: { bold: true, color: "#1D6F42", fill: "#AABBCC" } },
      B1: { value: "Two words" },
      C1: { value: true },
      D1: { value: 42 },
    });
  });

  it("resolves formulas copied by reference through the resolver", () => {
    const snapshot: UniverWorkbook = {
      ...options,
      styles: {},
      sheetOrder: ["s"],
      sheets: {
        s: {
          name: "Data",
          cellData: { 0: { 1: { f: "=A1*2", si: "x", v: 2 } }, 1: { 1: { si: "x", v: 4 } } },
        },
      },
    };
    const result = workbookFromUniver(snapshot, {
      resolveFormula: (sheetId, row, column) => (sheetId === "s" && row === 1 && column === 1 ? "=A2*2" : null),
    });
    expect(result.ok && result.workbook.sheets[0]!.cells.B2).toEqual({ value: 4, formula: "=A2*2" });
  });

  it("drops what the model cannot hold: single-cell and overlapping merges, auto heights, unknown styles", () => {
    const snapshot: UniverWorkbook = {
      ...options,
      styles: {},
      sheetOrder: ["s"],
      sheets: {
        s: {
          name: "Data",
          cellData: { 0: { 0: { v: "x", s: { fs: 14, ff: "Arial" } } } },
          mergeData: [
            { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 },
            { startRow: 1, endRow: 2, startColumn: 0, endColumn: 1 },
            { startRow: 2, endRow: 3, startColumn: 1, endColumn: 2 },
          ],
          rowData: { 0: { h: 40, ia: 1 } },
        },
      },
    };
    const result = workbookFromUniver(snapshot);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const sheet = result.workbook.sheets[0]!;
    expect(sheet.cells.A1).toEqual({ value: "x" });
    expect(sheet.merges).toEqual(["A2:B3"]);
    expect(sheet.rows).toBeUndefined();
  });

  it("keeps a chosen height equal to the default, which the editor stores without a size", () => {
    const snapshot: UniverWorkbook = {
      ...options,
      styles: {},
      sheetOrder: ["s"],
      sheets: { s: { name: "Data", cellData: {}, rowData: { 0: { ia: 0 }, 1: { ia: 1 }, 2: {} } } },
    };
    const result = workbookFromUniver(snapshot);
    expect(result.ok && result.workbook.sheets[0]?.rows).toEqual({ "1": { height: 24 } });
  });

  it("renames sheets with names the model refuses and keeps ids unique", () => {
    const snapshot: UniverWorkbook = {
      ...options,
      styles: {},
      sheetOrder: ["a", "b", "c d"],
      sheets: { a: { name: "Q1/Q2" }, b: { name: "q1 q2" }, "c d": { name: "Notes" } },
    };
    const result = workbookFromUniver(snapshot);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.workbook.sheets.map((sheet) => sheet.name)).toEqual(["Q1 Q2", "q1 q2 (2)", "Notes"]);
    expect(result.workbook.sheets[2]!.id).toMatch(/^sheet-\d+$/);
  });
});
