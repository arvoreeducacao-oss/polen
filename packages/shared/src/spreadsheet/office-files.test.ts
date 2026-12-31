import { describe, expect, it } from "vitest";
import { read, utils, write } from "xlsx";
import type { Workbook } from "./workbook.ts";
import { parseCsv, sheetToCsv, workbookFromCsv, workbookFromXlsx, workbookToXlsx } from "./office-files.ts";

const forecast: Workbook = {
  schemaVersion: 1,
  sheets: [
    {
      id: "sheet-1",
      name: "By region",
      cells: {
        A1: { value: "Seats by region", style: { bold: true } },
        B1: { value: "Q1" },
        C1: { value: "Q2" },
        A2: { value: "Iberia" },
        B2: { value: 7100, style: { numberFormat: "#,##0" } },
        C2: { value: 7900, style: { numberFormat: "#,##0" } },
        A3: { value: "Total" },
        B3: { formula: "=SUM(B2:B2)", value: 7100 },
        C3: { formula: "=SUM(C2:C2)" },
        D3: { formula: "=C3/B3-1", value: "#DIV/0!" },
        E1: { value: true },
      },
      columns: { A: { width: 150 }, B: { width: 92 } },
      rows: { "1": { height: 28 } },
      merges: ["A5:C5"],
      frozen: { rows: 1, columns: 0 },
    },
    { id: "sheet-2", name: "Assumptions", cells: { A1: { value: "Growth" }, B1: { value: 0.35 } } },
  ],
};

describe("xlsx", () => {
  it("keeps values, formulas, number formats, merges, widths and heights through a round trip", () => {
    const result = workbookFromXlsx(workbookToXlsx(forecast));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [sheet, assumptions] = result.workbook.sheets;
    expect(sheet!.name).toBe("By region");
    expect(sheet!.cells.A1).toEqual({ value: "Seats by region" });
    expect(sheet!.cells.B2).toEqual({ value: 7100, style: { numberFormat: "#,##0" } });
    expect(sheet!.cells.B3).toEqual({ value: 7100, formula: "=SUM(B2:B2)" });
    expect(sheet!.cells.C3?.formula).toBe("=SUM(C2:C2)");
    expect(sheet!.cells.D3?.formula).toBe("=C3/B3-1");
    expect(sheet!.cells.E1).toEqual({ value: true });
    expect(sheet!.merges).toEqual(["A5:C5"]);
    expect(sheet!.columns?.A?.width).toBe(150);
    expect(sheet!.columns?.B?.width).toBe(92);
    expect(sheet!.rows?.["1"]?.height).toBe(28);
    expect(assumptions!.cells.B1).toEqual({ value: 0.35 });
  });

  it("reads a file made elsewhere, renaming clashing sheets", () => {
    const book = utils.book_new();
    utils.book_append_sheet(
      book,
      utils.aoa_to_sheet([
        ["Region", "Seats"],
        ["Nordics", 3300],
      ]),
      "Data",
    );
    const second = utils.aoa_to_sheet([["x"]]);
    second.A2 = { t: "n", f: "1+1", v: 2 };
    second["!ref"] = "A1:A2";
    utils.book_append_sheet(book, second, "Notes");
    const result = workbookFromXlsx(new Uint8Array(write(book, { type: "array", bookType: "xlsx" })));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.workbook.sheets[0]!.cells.B2).toEqual({ value: 3300 });
    expect(result.workbook.sheets[1]!.cells.A2).toEqual({ value: 2, formula: "=1+1" });
  });

  it("writes a file Excel readers open, with the sheet order kept", () => {
    const book = read(workbookToXlsx(forecast), { type: "array", cellFormula: true });
    expect(book.SheetNames).toEqual(["By region", "Assumptions"]);
    expect(book.Sheets["By region"]!.B3!.f).toBe("SUM(B2:B2)");
  });

  it("refuses bytes that are not a spreadsheet", () => {
    expect(workbookFromXlsx(new Uint8Array([1, 2, 3, 4]))).toMatchObject({ ok: false });
  });
});

describe("csv export", () => {
  it("writes values from A1 with computed results and Excel's line endings", () => {
    const csv = sheetToCsv(forecast.sheets[0]!);
    expect(csv.startsWith("\uFEFFSeats by region,Q1,Q2,,TRUE\r\n")).toBe(true);
    expect(csv).toContain("\r\nTotal,7100,,#DIV/0!,\r\n");
  });

  it("escapes text that a spreadsheet would run as a formula", () => {
    const csv = sheetToCsv({
      id: "s",
      name: "S",
      cells: {
        A1: { value: '=HYPERLINK("https://example.com")' },
        A2: { value: "+1" },
        A3: { value: "@SUM(A1)" },
        A4: { value: "-2" },
        A5: { value: -2 },
      },
    });
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toBe('"\'=HYPERLINK(""https://example.com"")"');
    expect(lines[1]).toBe("'+1");
    expect(lines[2]).toBe("'@SUM(A1)");
    expect(lines[3]).toBe("'-2");
    expect(lines[4]).toBe("-2");
  });

  it("quotes commas, quotes, line breaks and edge spaces", () => {
    const csv = sheetToCsv({
      id: "s",
      name: "S",
      cells: {
        A1: { value: "Iberia, Spain" },
        B1: { value: 'The "big" one' },
        C1: { value: "two\nlines" },
        D1: { value: " pad" },
      },
    });
    expect(csv).toBe('\uFEFF"Iberia, Spain","The ""big"" one","two\nlines"," pad"\r\n');
  });
});

describe("csv import", () => {
  it("parses quotes, escaped quotes, CRLF and a trailing line", () => {
    expect(parseCsv('a,"b, c","say ""hi"""\r\n1,2,3\r\n')).toEqual([
      ["a", "b, c", 'say "hi"'],
      ["1", "2", "3"],
    ]);
  });

  it("detects semicolon and tab separators", () => {
    expect(parseCsv("a;b;c\n1;2;3")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("turns plain numbers into numbers and keeps everything else as text, never as a formula", () => {
    const result = workbookFromCsv("\uFEFFRegion,Seats,Code,Note\nNordics,3300,00123,=SUM(B2)\n", "Pipeline export");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const sheet = result.workbook.sheets[0]!;
    expect(sheet.name).toBe("Pipeline export");
    expect(sheet.cells.B2).toEqual({ value: 3300 });
    expect(sheet.cells.C2).toEqual({ value: "00123" });
    expect(sheet.cells.D2).toEqual({ value: "=SUM(B2)" });
  });

  it("says when the file has nothing in it", () => {
    expect(workbookFromCsv("\n\n", "Empty")).toEqual({ ok: false, reason: "empty" });
  });
});
