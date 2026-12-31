import { describe, expect, it } from "vitest";
import { spreadsheetKind } from "./kind.ts";
import { workbookFromModelInput } from "./model-input.ts";
import { workbookModelView } from "./model-view.ts";
import { workbookSearchText } from "./search-text.ts";
import { Workbook, parseWorkbookContent, serializeWorkbook } from "./workbook.ts";

const forecastInput = {
  sheets: [
    {
      name: "By region",
      rows: [
        ["Seats by region", "Q1", "Q2", "Growth"],
        ["Iberia", 7100, 7900, "=C2/B2-1"],
        ["France", 6400, 6700, "=C3/B3-1"],
        ["Total", "=SUM(B2:B3)", "=SUM(C2:C3)", "=C4/B4-1"],
      ],
      formats: [
        { range: "A1:D1", style: { bold: true } },
        { range: "D2:D4", style: { numberFormat: "0%" } },
      ],
      columnWidths: [150, 92, 92],
      frozen: { rows: 1, columns: 0 },
    },
    { name: "Assumptions", rows: [["Growth", 0.35]] },
  ],
};

function forecast(): Workbook {
  const result = workbookFromModelInput(forecastInput);
  if (!result.ok) throw new Error(result.message);
  return result.workbook;
}

describe("workbookFromModelInput", () => {
  it("builds every sheet with rows, formats, widths and frozen panes", () => {
    const workbook = forecast();
    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(["By region", "Assumptions"]);
    const sheet = workbook.sheets[0]!;
    expect(sheet.cells.A1).toEqual({ value: "Seats by region", style: { bold: true } });
    expect(sheet.cells.B4).toEqual({ formula: "=SUM(B2:B3)" });
    expect(sheet.cells.D4).toEqual({ formula: "=C4/B4-1", style: { numberFormat: "0%" } });
    expect(sheet.columns).toEqual({ A: { width: 150 }, B: { width: 92 }, C: { width: 92 } });
    expect(sheet.frozen).toEqual({ rows: 1, columns: 0 });
    expect(workbook.sheets[1]!.cells.B1).toEqual({ value: 0.35 });
  });

  it("writes large inputs in several steps", () => {
    const rows = Array.from({ length: 3_000 }, (_, index) => Array.from({ length: 10 }, () => index));
    const result = workbookFromModelInput({ sheets: [{ name: "Data", rows }] });
    expect(result.ok).toBe(true);
    if (result.ok) expect(Object.keys(result.workbook.sheets[0]!.cells)).toHaveLength(30_000);
  });

  it("explains a bad input", () => {
    const result = workbookFromModelInput({ sheets: [] });
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.message).toContain("sheets");
  });

  it("refuses two sheets with the same name", () => {
    const result = workbookFromModelInput({ sheets: [{ name: "Data" }, { name: "data" }] });
    expect(result).toMatchObject({ ok: false });
  });
});

describe("content", () => {
  it("round-trips through JSON and refuses invalid content", () => {
    const workbook = forecast();
    expect(parseWorkbookContent(serializeWorkbook(workbook))).toEqual({ ok: true, workbook });
    expect(parseWorkbookContent("not json")).toMatchObject({ ok: false });
    expect(parseWorkbookContent(JSON.stringify({ schemaVersion: 2, sheets: [] }))).toMatchObject({ ok: false });
  });

  it("refuses lowercase or absolute cell keys and overlapping merges", () => {
    const base = { schemaVersion: 1, sheets: [{ id: "s", name: "S", cells: {} }] };
    expect(Workbook.safeParse({ ...base, sheets: [{ ...base.sheets[0], cells: { b3: { value: 1 } } }] }).success).toBe(
      false,
    );
    expect(Workbook.safeParse({ ...base, sheets: [{ ...base.sheets[0], merges: ["A1:B2", "B2:C3"] }] }).success).toBe(
      false,
    );
  });
});

describe("workbookModelView", () => {
  it("shows each sheet as a grid with formulas and their values", () => {
    const workbook = forecast();
    workbook.sheets[0]!.cells.B4 = { ...workbook.sheets[0]!.cells.B4, value: 13500 };
    const view = workbookModelView(workbook);
    expect(view.ok).toBe(true);
    if (!view.ok) return;
    expect(view.text).toContain('## Sheet "By region" (sheet 1 of 2, used range A1:D4, frozen 1 rows and 0 columns)');
    expect(view.text).toContain("| | A | B | C | D |");
    expect(view.text).toContain("| 4 | Total | =SUM(B2:B3) → 13500 | =SUM(C2:C3) → ? | =C4/B4-1 → ? |");
    expect(view.text).toContain('## Sheet "Assumptions" (sheet 2 of 2, used range A1:B1)');
  });

  it("names hidden rows and columns in the sheet header", () => {
    const workbook: Workbook = {
      schemaVersion: 1,
      sheets: [
        {
          id: "sheet-1",
          name: "Budget",
          cells: { A1: { value: "Item" } },
          rows: {
            "3": { hidden: true },
            "4": { hidden: true, height: 30 },
            "7": { hidden: true },
            "9": { height: 40 },
          },
          columns: { C: { hidden: true } },
        },
      ],
    };
    const view = workbookModelView(workbook);
    expect(view.ok && view.text).toContain(
      '## Sheet "Budget" (sheet 1 of 1, used range A1, hidden rows 3:4, 7, hidden columns C)',
    );
  });

  it("reads one range of one sheet and escapes pipes and line breaks", () => {
    const workbook = forecast();
    workbook.sheets[0]!.cells.A3 = { value: "France | Monaco\nand Corsica" };
    const view = workbookModelView(workbook, { range: "'By region'!A3:B3" });
    expect(view).toMatchObject({ ok: true });
    if (!view.ok) return;
    expect(view.text).toContain("showing A3:B3");
    expect(view.text).toContain("| 3 | France \\| Monaco\\nand Corsica | 6400 |");
    expect(view.text).not.toContain("Assumptions");
  });

  it("stops at the cell limit and says how to read the rest", () => {
    const rows = Array.from({ length: 100 }, (_, index) => [`Row ${index + 1}`, index]);
    const result = workbookFromModelInput({ sheets: [{ name: "Data", rows }] });
    if (!result.ok) throw new Error(result.message);
    const view = workbookModelView(result.workbook, { cellLimit: 20 });
    if (!view.ok) throw new Error(view.message);
    expect(view.text).toContain("| 10 | Row 10 | 9 |");
    expect(view.text).not.toContain("| 11 |");
    expect(view.text).toContain("… 90 more rows with content in A11:B100");
  });

  it("stops at the character limit when long cells would make the grid too large", () => {
    const rows = Array.from({ length: 100 }, (_, index) => [`Row ${index + 1} ${"x".repeat(200)}`, index]);
    const result = workbookFromModelInput({ sheets: [{ name: "Data", rows }] });
    if (!result.ok) throw new Error(result.message);
    const view = workbookModelView(result.workbook, { cellLimit: 20_000, charLimit: 2_000 });
    if (!view.ok) throw new Error(view.message);
    expect(view.text).toContain("| 1 | Row 1 ");
    expect(view.text).not.toContain("| 100 |");
    expect(view.text).toMatch(/… \d+ more rows with content in A\d+:B100/);
    expect(view.text.length).toBeLessThan(3_000);
  });

  it("cuts a first row that alone is longer than the character limit", () => {
    const wide = Array.from({ length: 50 }, (_, index) => `Column ${index} ${"z".repeat(200)}`);
    const result = workbookFromModelInput({ sheets: [{ name: "Wide", rows: [wide, wide] }] });
    if (!result.ok) throw new Error(result.message);
    const view = workbookModelView(result.workbook, { charLimit: 1_000 });
    if (!view.ok) throw new Error(view.message);
    expect(view.text).toContain("| 1 | Column 0 ");
    expect(view.text).not.toContain("| 2 |");
    expect(view.text).toContain("… 1 more rows with content in A2:");
    expect(view.text.length).toBeLessThan(1_500);
  });

  it("names the sheets when the asked one is missing", () => {
    expect(workbookModelView(forecast(), { sheet: "Inputs" })).toEqual({
      ok: false,
      message: 'There is no sheet "Inputs". The sheets are "By region", "Assumptions".',
    });
  });
});

describe("workbookSearchText", () => {
  it("indexes sheet names and values in reading order, without formulas", () => {
    const text = workbookSearchText(forecast());
    expect(text.startsWith("By region\nSeats by region\nQ1\nQ2\nGrowth\nIberia\n7100")).toBe(true);
    expect(text).toContain("Assumptions");
    expect(text).not.toContain("=SUM");
  });
});

describe("spreadsheetKind", () => {
  it("runs the whole cycle the AI uses: create, edit, read", () => {
    const created = spreadsheetKind.fromModelInput(forecastInput);
    if (!created.ok) throw new Error(created.message);
    const edited = spreadsheetKind.applyOps(created.value, [
      { op: "set_range", sheet: "By region", range: "A3:C3", values: [["Italy", 4800, 5000]] },
    ]);
    if (!edited.ok) throw new Error(edited.message);
    expect(edited.value.written).toEqual([{ sheet: "By region", range: "A3:C3" }]);
    const content = spreadsheetKind.serialize(edited.value.workbook);
    const reread = spreadsheetKind.parse(content);
    if (!reread.ok) throw new Error(reread.message);
    const view = spreadsheetKind.toModelView(reread.value, { sheet: "By region" });
    expect(view.ok && view.value.includes("| 3 | Italy | 4800 | 5000 | =C3/B3-1 → ? |")).toBe(true);
  });
});
