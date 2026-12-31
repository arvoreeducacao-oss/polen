import { workbookToXlsx } from "@polen/shared/spreadsheet/office-files";
import { describe, expect, it } from "vitest";
import { videoTableFromFile } from "./video-data.ts";

const file = (name: string, mime: string, content: string | Uint8Array) => ({
  name,
  mime,
  bytes: typeof content === "string" ? new TextEncoder().encode(content) : content,
});
const rowsOf = (table: { rows: string }) => JSON.parse(table.rows) as unknown;

describe("a file as the data of a video", () => {
  it("reads a CSV, whatever separates its columns", () => {
    const table = videoTableFromFile(
      { name: "orders", file: "orders.csv" },
      file("orders.csv", "text/csv", "day;city\n2026-03-14;Oslo\n2026-03-15;Lima\n"),
    );
    expect(table.columns).toEqual(["day", "city"]);
    expect(rowsOf(table)).toEqual([
      ["2026-03-14", "Oslo"],
      ["2026-03-15", "Lima"],
    ]);
  });

  it("reads a sheet of an Excel file, with dates as text", () => {
    const xlsx = workbookToXlsx({
      schemaVersion: 1,
      sheets: [
        { id: "a", name: "Notes", cells: { A1: { value: "nothing here" } } },
        {
          id: "b",
          name: "Orders",
          cells: {
            A1: { value: "day" },
            B1: { value: "total" },
            A2: { value: 46095, style: { numberFormat: "dd/mm/yyyy" } },
            B2: { value: 12, style: { numberFormat: '#,##0 "days"' } },
            A1048576: { value: "the end" },
          },
        },
      ],
    });
    const attached = file("orders.xlsx", "application/octet-stream", xlsx);
    const table = videoTableFromFile({ name: "orders", file: "orders.xlsx", sheet: "orders" }, attached);
    expect(rowsOf(table)).toEqual([
      ["2026-03-14", 12],
      ["the end", null],
    ]);
    expect(() => videoTableFromFile({ name: "orders", file: "orders.xlsx", sheet: "Sales" }, attached)).toThrow(
      "It has: Notes, Orders.",
    );
  });

  it("reads a JSON list of objects and refuses anything else", () => {
    const table = videoTableFromFile(
      { name: "orders", file: "orders.json" },
      file("orders.json", "application/json", '[{"city":"Oslo","total":2},{"city":"Lima","late":true}]'),
    );
    expect(table.columns).toEqual(["city", "total", "late"]);
    expect(rowsOf(table)).toEqual([
      ["Oslo", 2, null],
      ["Lima", null, "true"],
    ]);
    expect(() =>
      videoTableFromFile({ name: "orders", file: "a.json" }, file("a.json", "application/json", '{"a":1}')),
    ).toThrow("must be a JSON list");
    expect(() =>
      videoTableFromFile({ name: "orders", file: "a.pdf" }, file("a.pdf", "application/pdf", "%PDF")),
    ).toThrow("is not a CSV, Excel or JSON file");
  });
});
