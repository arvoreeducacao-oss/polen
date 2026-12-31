import { afterEach, describe, expect, it, vi } from "vitest";
import { workbookFromModelInput, type Workbook } from "@polen/shared/spreadsheet";
import { evaluateWorkbook } from "./evaluate.ts";

function forecast(): Workbook {
  const result = workbookFromModelInput({
    sheets: [
      {
        name: "By region",
        rows: [
          ["Region", "Q1", "Q2", "Growth"],
          ["Iberia", 7100, "=B2*(1+Assumptions!B1)", "=C2/B2-1"],
          ["France", 6400, 6700, "=C3/B3-1"],
          ["Total", "=SUM(B2:B3)", "=SUM(C2:C3)", "=C4/B4-1"],
          ["Broken", "=B4/0", "=NOPE(1)", null],
        ],
        formats: [{ range: "D2:D4", style: { numberFormat: "0%" } }],
      },
      { name: "Assumptions", rows: [["Growth", 0.35]] },
    ],
  });
  if (!result.ok) throw new Error(result.message);
  return result.workbook;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("evaluateWorkbook", () => {
  it("computes formulas across sheets and keeps everything else as it was", async () => {
    const { workbook, complete } = await evaluateWorkbook(forecast());
    expect(complete).toBe(true);
    const cells = workbook.sheets[0]!.cells;
    expect(cells.C2).toEqual({ formula: "=B2*(1+Assumptions!B1)", value: 9585 });
    expect(cells.B4).toEqual({ formula: "=SUM(B2:B3)", value: 13500 });
    expect(cells.C4?.value).toBe(16285);
    expect(cells.D4?.style).toEqual({ numberFormat: "0%" });
    expect(cells.D4?.value).toBeCloseTo(16285 / 13500 - 1, 10);
    expect(workbook.sheets[1]).toEqual(forecast().sheets[1]);
  });

  it("reports spreadsheet errors as values", async () => {
    const cells = (await evaluateWorkbook(forecast())).workbook.sheets[0]!.cells;
    expect(cells.B5?.value).toBe("#DIV/0!");
    expect(cells.C5?.value).toBe("#NAME?");
  });

  it("never runs functions that reach the network", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const workbook: Workbook = {
      schemaVersion: 1,
      sheets: [
        {
          id: "sheet-1",
          name: "Sheet1",
          cells: {
            A1: { formula: '=IMAGE("https://example.com/pixel.png")' },
            A2: { formula: '=HYPERLINK("https://example.com")' },
          },
        },
      ],
    };
    const cells = (await evaluateWorkbook(workbook)).workbook.sheets[0]!.cells;
    expect(cells.A1?.value).toBe("#NAME?");
    expect(cells.A2?.value).toBe("#NAME?");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("replaces a stale cached value", async () => {
    const workbook = forecast();
    workbook.sheets[0]!.cells.B4 = { formula: "=SUM(B2:B3)", value: 1 };
    expect((await evaluateWorkbook(workbook)).workbook.sheets[0]!.cells.B4?.value).toBe(13500);
  });

  it("returns a workbook without formulas untouched", async () => {
    const workbook: Workbook = { schemaVersion: 1, sheets: [{ id: "s", name: "S", cells: { A1: { value: 1 } } }] };
    expect(await evaluateWorkbook(workbook)).toEqual({ workbook, complete: true });
  });
});
