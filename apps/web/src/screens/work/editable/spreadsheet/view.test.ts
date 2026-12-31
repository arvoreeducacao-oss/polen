import { describe, expect, it } from "vitest";
import { read } from "xlsx";
import { serializeWorkbook, type Workbook } from "@polen/shared/spreadsheet";
import { editableKindViewFor } from "../registry.ts";
import { rememberActiveSheet } from "./active-sheet.ts";
import { spreadsheetKindView } from "./view.ts";

const workbook: Workbook = {
  schemaVersion: 1,
  sheets: [
    {
      id: "sheet-1",
      name: "By region",
      cells: { A1: { value: "Region" }, B1: { value: "Seats" }, A2: { value: "=Iberia" }, B2: { value: 7100 } },
    },
    { id: "sheet-2", name: "Assumptions", cells: { A1: { value: "Growth" } } },
  ],
};

const context = { artifactId: "art_forecast", title: "Seat forecast 2027", theme: "light" as const };

describe("spreadsheet kind view", () => {
  it("is the view registered for spreadsheets", () => {
    expect(editableKindViewFor("spreadsheet")).toBe(spreadsheetKindView);
    expect(spreadsheetKindView.exporters.map((exporter) => exporter.id)).toEqual(["xlsx", "csv"]);
  });

  it("exports an Excel workbook with every sheet", async () => {
    const xlsx = spreadsheetKindView.exporters.find((exporter) => exporter.id === "xlsx")!;
    const blob = await xlsx.run(serializeWorkbook(workbook), context);
    expect(blob.type).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const book = read(new Uint8Array(await blob.arrayBuffer()), { type: "array" });
    expect(book.SheetNames).toEqual(["By region", "Assumptions"]);
  });

  it("exports the first sheet as CSV when no sheet was opened, with text that could run as a formula escaped", async () => {
    const csv = spreadsheetKindView.exporters.find((exporter) => exporter.id === "csv")!;
    const text = await (await csv.run(serializeWorkbook(workbook), context)).text();
    expect(text.replace(/^\uFEFF/, "")).toBe("Region,Seats\r\n'=Iberia,7100\r\n");
  });

  it("exports the sheet the person has open in the editor", async () => {
    rememberActiveSheet("art_other", "sheet-2");
    const csv = spreadsheetKindView.exporters.find((exporter) => exporter.id === "csv")!;
    const text = await (await csv.run(serializeWorkbook(workbook), { ...context, artifactId: "art_other" })).text();
    expect(text.replace(/^\uFEFF/, "")).toBe("Growth\r\n");
  });

  it("refuses stored content that is not a workbook", async () => {
    const csv = spreadsheetKindView.exporters.find((exporter) => exporter.id === "csv")!;
    await expect(csv.run("{}", context)).rejects.toThrow();
  });
});
