import { describe, expect, it } from "vitest";
import type { Workbook } from "@polen/shared/spreadsheet";
import { previewSpreadsheetCreate, previewSpreadsheetEdit } from "./preview.ts";

const sales: Workbook = {
  schemaVersion: 1,
  sheets: [
    {
      id: "sheet-1",
      name: "Sales",
      cells: { A1: { value: "Region" }, B1: { value: "Q1" }, A2: { value: "North" }, B2: { value: 12000 } },
    },
  ],
};

describe("previewSpreadsheetCreate", () => {
  it("shows the rows written so far and follows the last cell", () => {
    const draft = previewSpreadsheetCreate({
      sheets: [
        {
          name: "Sales",
          rows: [
            ["Region", "Q1"],
            ["North", 12000],
            ["South", 98],
          ],
        },
      ],
    });
    expect(draft?.content.sheets[0]?.cells.B3).toEqual({ value: 98 });
    expect(draft?.focus).toBe("sheet-1!B3");
    expect(draft?.activity).toEqual({ code: "filling_row", current: 3, total: null });
  });

  it("keeps the cells of a row that is still arriving and ignores a sheet without a name yet", () => {
    const draft = previewSpreadsheetCreate({
      sheets: [
        {
          name: "Sales",
          rows: [
            ["Region", "Q1"],
            ["North", { half: true }],
          ],
        },
        { rows: [["x"]] },
      ],
    });
    expect(draft?.content.sheets).toHaveLength(1);
    expect(draft?.content.sheets[0]?.cells.A2).toEqual({ value: "North" });
    expect(draft?.content.sheets[0]?.cells.B2).toBeUndefined();
    expect(draft?.focus).toBe("sheet-1!A2");
  });

  it("follows the second sheet once it gets rows, and waits for anything to show", () => {
    const draft = previewSpreadsheetCreate({
      sheets: [
        { name: "Sales", rows: [["Region"]] },
        { name: "Targets", rows: [["Goal", 60000]] },
      ],
    });
    expect(draft?.focus).toMatch(/!B1$/);
    expect(draft?.focus).not.toBe("sheet-1!B1");
    expect(previewSpreadsheetCreate({})).toBeNull();
    expect(previewSpreadsheetCreate({ sheets: [{ name: "Sales" }] })?.activity).toEqual({
      code: "filling_sheet",
      current: null,
      total: null,
    });
  });
});

describe("previewSpreadsheetEdit", () => {
  it("writes the rows of a range as they arrive and counts them against the range", () => {
    const draft = previewSpreadsheetEdit(sales, [
      { op: "set_range", sheet: "Sales", range: "C1:C4", values: [["Growth"], ["=B2*2"]] },
    ]);
    expect(draft?.content.sheets[0]?.cells.C2).toEqual({ value: "=B2*2", style: { color: "#7D8582" } });
    expect(draft?.focus).toBe("sheet-1!C2");
    expect(draft?.activity).toEqual({ code: "filling_row", current: 2, total: 4 });
  });

  it("keeps what applied when the last operation is still arriving", () => {
    const draft = previewSpreadsheetEdit(sales, [
      { op: "set_range", sheet: "Sales", range: "C1", values: [["Growth"]] },
      { op: "format_range", sheet: "Sales" },
    ]);
    expect(draft?.content.sheets[0]?.cells.C1).toEqual({ value: "Growth" });
    expect(draft?.focus).toBe("sheet-1!C1");
    expect(previewSpreadsheetEdit(sales, [{ op: "set_ran" }])).toBeNull();
  });

  it("shows formatting without moving the cursor anywhere new", () => {
    const draft = previewSpreadsheetEdit(sales, [
      { op: "format_range", sheet: "Sales", range: "A1:B1", style: { bold: true } },
    ]);
    expect(draft?.content.sheets[0]?.cells.A1?.style).toEqual({ bold: true });
    expect(draft?.focus).toBeNull();
    expect(draft?.activity).toEqual({ code: "filling_sheet", current: null, total: null });
  });
});
