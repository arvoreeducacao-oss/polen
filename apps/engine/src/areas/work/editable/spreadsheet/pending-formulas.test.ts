import { describe, expect, it } from "vitest";
import { formulaReferences } from "./pending-formulas.ts";
import { previewSpreadsheetCreate, previewSpreadsheetEdit } from "./preview.ts";
import type { Workbook } from "@polen/shared/spreadsheet";

const muted = { color: "#7D8582" };

describe("formulaReferences", () => {
  it("finds cells, ranges and other sheets, and skips functions, strings and sheet names", () => {
    expect(formulaReferences("=SUM(B2:B7)*$C$1+'Q1 plan'!D4+Assumptions!B1")).toEqual([
      { sheet: null, end: { row: 6, column: 1 } },
      { sheet: null, end: { row: 0, column: 2 } },
      { sheet: "Q1 plan", end: { row: 3, column: 3 } },
      { sheet: "Assumptions", end: { row: 0, column: 1 } },
    ]);
    expect(formulaReferences('=LOG10(A2)&"see C9"&ATAN2(1,2)')).toEqual([{ sheet: null, end: { row: 1, column: 0 } }]);
  });
});

describe("live preview of unfinished formulas", () => {
  it("shows the formula still being written as muted text instead of computing it", () => {
    const draft = previewSpreadsheetCreate({
      sheets: [
        {
          name: "Budget",
          rows: [
            ["Item", "Cost"],
            ["Rent", 1200],
            ["Total", "=ROUN"],
          ],
        },
      ],
    });
    expect(draft?.content.sheets[0]?.cells.B3).toEqual({ value: "=ROUN", style: muted });
    expect(draft?.focus).toBe("sheet-1!B3");
  });

  it("computes a formula once a later cell arrives and everything it reads is there", () => {
    const draft = previewSpreadsheetCreate({
      sheets: [{ name: "Budget", rows: [["Item", "Cost", "Tax"], ["Rent", 1200, "=B2*0.1"], ["Fees"]] }],
    });
    expect(draft?.content.sheets[0]?.cells.C2).toEqual({ formula: "=B2*0.1" });
  });

  it("holds a formula that reads cells or sheets that have not arrived yet", () => {
    const draft = previewSpreadsheetCreate({
      sheets: [
        {
          name: "Budget",
          rows: [
            ["Item", "Cost", "Share", "Grown"],
            ["Rent", 1200, "=B2/B4", "=B2*(1+Assumptions!B1)"],
            ["Fees", 300],
          ],
        },
      ],
    });
    const cells = draft?.content.sheets[0]?.cells;
    expect(cells?.C2).toEqual({ value: "=B2/B4", style: muted });
    expect(cells?.D2).toEqual({ value: "=B2*(1+Assumptions!B1)", style: muted });
  });

  it("keeps the cell's own style under the muted look", () => {
    const draft = previewSpreadsheetCreate({
      sheets: [
        {
          name: "Budget",
          rows: [["Total", "=SUM(B2"]],
          formats: [{ range: "B1", style: { bold: true, numberFormat: "#,##0" } }],
        },
      ],
    });
    expect(draft?.content.sheets[0]?.cells.B1).toEqual({
      value: "=SUM(B2",
      style: { bold: true, numberFormat: "#,##0", ...muted },
    });
  });

  it("holds only the cell being written when the AI edits a sheet", () => {
    const sales: Workbook = {
      schemaVersion: 1,
      sheets: [{ id: "sheet-1", name: "Sales", cells: { A1: { value: 5 }, B1: { formula: "=A1*2", value: 10 } } }],
    };
    const draft = previewSpreadsheetEdit(sales, [{ op: "set_range", range: "C1:D1", values: [["=A1+B1", "=A1+B"]] }]);
    const cells = draft?.content.sheets[0]?.cells;
    expect(cells?.B1).toEqual({ formula: "=A1*2", value: 10 });
    expect(cells?.C1).toEqual({ formula: "=A1+B1" });
    expect(cells?.D1).toEqual({ value: "=A1+B", style: muted });
  });
});
