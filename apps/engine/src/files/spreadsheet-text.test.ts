import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Workbook } from "@polen/shared/spreadsheet";
import { workbookToXlsx } from "@polen/shared/spreadsheet/office-files";
import { openDatabase } from "../db/client.ts";
import { FileService } from "./service.ts";
import { isWorkbookFile, spreadsheetFileText } from "./spreadsheet-text.ts";

const xlsxMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const pipeline: Workbook = {
  schemaVersion: 1,
  sheets: [
    {
      id: "sheet-1",
      name: "Pipeline",
      cells: {
        A1: { value: "Region" },
        B1: { value: "Seats" },
        A2: { value: "Iberia" },
        B2: { value: 7100 },
        A3: { value: "Nordics" },
        B3: { value: 3300 },
        A4: { value: "Total" },
        B4: { formula: "=SUM(B2:B3)", value: 10400 },
      },
    },
    { id: "sheet-2", name: "Notes", cells: { A1: { value: "Northwind renewals" } } },
  ],
};

describe("spreadsheetFileText", () => {
  it("reads every sheet of an Excel file as an A1 grid with formulas and their values", () => {
    const text = spreadsheetFileText({ name: "pipeline.xlsx", mime: xlsxMime }, workbookToXlsx(pipeline));
    expect(text).toContain('Spreadsheet file "pipeline.xlsx"');
    expect(text).toContain('## Sheet "Pipeline" (sheet 1 of 2, used range A1:B4)');
    expect(text).toContain("| 4 | Total | =SUM(B2:B3) → 10400 |");
    expect(text).toContain('## Sheet "Notes"');
  });

  it("says how many rows were left out of a large file", () => {
    const cells: Workbook["sheets"][number]["cells"] = {};
    for (let row = 1; row <= 50; row += 1) {
      cells[`A${row}`] = { value: `Row ${row}` };
      cells[`B${row}`] = { value: row };
    }
    const big: Workbook = { schemaVersion: 1, sheets: [{ id: "sheet-1", name: "Big", cells }] };
    const text = spreadsheetFileText({ name: "big.xlsx", mime: xlsxMime }, workbookToXlsx(big), { cellLimit: 20 });
    expect(text).toContain("… 40 more rows with content in A11:B50 are not shown here.");
  });

  it("keeps a workbook with long cells under the character limit", () => {
    const cells: Workbook["sheets"][number]["cells"] = {};
    for (let row = 1; row <= 200; row += 1) cells[`A${row}`] = { value: `Note ${row} ${"y".repeat(250)}` };
    const wide: Workbook = { schemaVersion: 1, sheets: [{ id: "sheet-1", name: "Notes", cells }] };
    const text = spreadsheetFileText({ name: "notes.xlsx", mime: xlsxMime }, workbookToXlsx(wide), {
      charLimit: 5_000,
    });
    expect(text).not.toBeNull();
    expect(text!.length).toBeLessThan(6_000);
    expect(text).toContain("more rows with content in");
  });

  it("leaves other files and unreadable spreadsheets to the usual handling", () => {
    expect(isWorkbookFile({ name: "notes.md", mime: "text/markdown" })).toBe(false);
    expect(isWorkbookFile({ name: "seats.csv", mime: "text/csv" })).toBe(false);
    expect(isWorkbookFile({ name: "budget.ods", mime: "application/octet-stream" })).toBe(true);
    expect(spreadsheetFileText({ name: "notes.md", mime: "text/markdown" }, new Uint8Array([1]))).toBeNull();
    expect(spreadsheetFileText({ name: "broken.xlsx", mime: xlsxMime }, new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

describe("attachments", () => {
  it("send an attached Excel file to the model as its grid, with the tool that opens it to edit", async () => {
    const { db } = await openDatabase({ memory: true });
    const files = new FileService({ db, dataDir: mkdtempSync(join(tmpdir(), "polen-sheets-")) });
    const stored = await files.save({ name: "pipeline.xlsx", mime: xlsxMime, bytes: workbookToXlsx(pipeline) });
    const block = await files.toProviderBlock(stored.id);
    expect(block).toMatchObject({ type: "file_text", name: "pipeline.xlsx" });
    const text = block && "text" in block ? block.text : "";
    expect(text).toContain("=SUM(B2:B3) → 10400");
    expect(text).toContain("open it as an editable spreadsheet with import_spreadsheet.");
  });
});
