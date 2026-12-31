import { describe, expect, it } from "vitest";
import { shiftCellAnchor, workbookCellAnchor, workbookCellShifts } from "./comment-cells.ts";
import { Workbook } from "./workbook.ts";

const workbook = Workbook.parse({
  schemaVersion: 1,
  sheets: [
    {
      id: "sheet-1",
      name: "2026",
      cells: { A1: { value: "Month" }, C1: { value: "Readers" }, A5: { value: "Apr" }, C5: { value: 1240 } },
    },
    { id: "sheet-2", name: "2025", cells: {} },
  ],
});

describe("cell anchors an agent asks for", () => {
  it("takes a cell or a range with its column header and first value", () => {
    expect(workbookCellAnchor(workbook, undefined, "c5")).toEqual({
      ok: true,
      anchor: { sheet: "sheet-1", sheetName: "2026", range: "C5", header: "Readers", quote: "1240" },
    });
    expect(workbookCellAnchor(workbook, "2026", "$C$8:C5")).toMatchObject({ ok: true, anchor: { range: "C5:C8" } });
    expect(workbookCellAnchor(workbook, "2026", "A5:C5")).toMatchObject({
      ok: true,
      anchor: { header: "", quote: "Apr" },
    });
    expect(workbookCellAnchor(workbook, "2025", "B2")).toMatchObject({ ok: true, anchor: { sheet: "sheet-2" } });
  });

  it("names a missing sheet or a bad range", () => {
    expect(workbookCellAnchor(workbook, "2024", "A1")).toEqual({ ok: false, error: "There is no sheet named 2024." });
    expect(workbookCellAnchor(workbook, undefined, "A1:B2:C3")).toMatchObject({ ok: false });
  });
});

describe("cell anchors when lines move", () => {
  const anchor = { sheet: "sheet-1", sheetName: "2026", range: "D6:D8", header: "Readers", quote: "6140" };
  const rows = (type: "insert" | "delete", start: number, count: number) =>
    ({ sheet: "sheet-1", axis: "rows", type, start, count }) as const;

  it("follows the cells when rows go in or out above them, and grows or shrinks across them", () => {
    expect(shiftCellAnchor(anchor, rows("insert", 1, 2))?.range).toBe("D8:D10");
    expect(shiftCellAnchor(anchor, rows("delete", 0, 2))?.range).toBe("D4:D6");
    expect(shiftCellAnchor(anchor, rows("insert", 6, 1))?.range).toBe("D6:D9");
    expect(shiftCellAnchor(anchor, rows("delete", 6, 1))?.range).toBe("D6:D7");
    expect(shiftCellAnchor(anchor, { ...rows("insert", 0, 1), axis: "columns" })?.range).toBe("E6:E8");
  });

  it("leaves the cells alone below them or on another sheet, and marks them removed when deleted", () => {
    expect(shiftCellAnchor(anchor, rows("insert", 9, 3))).toBeNull();
    expect(shiftCellAnchor(anchor, { ...rows("insert", 0, 1), sheet: "sheet-2" })).toBeNull();
    expect(shiftCellAnchor(anchor, rows("delete", 4, 5))).toEqual({ ...anchor, removed: true });
    expect(shiftCellAnchor({ ...anchor, removed: true }, rows("insert", 0, 1))).toBeNull();
  });

  it("lists the line changes of agent operations in order, on the sheet each one names", () => {
    expect(
      workbookCellShifts(workbook, [
        { op: "insert_rows", sheet: "2026", before: 2, count: 3 },
        { op: "delete_columns", sheet: "2025", columns: "A" },
        { op: "set_range", sheet: "2026", range: "A1", values: [["Month"]] },
      ]),
    ).toEqual([
      { sheet: "sheet-1", axis: "rows", type: "insert", start: 1, count: 3 },
      { sheet: "sheet-2", axis: "columns", type: "delete", start: 0, count: 1 },
    ]);
  });
});
