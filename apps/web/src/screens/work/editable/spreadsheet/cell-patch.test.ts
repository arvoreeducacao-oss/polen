import { describe, expect, it } from "vitest";
import { workbookToUniver, type Workbook } from "@polen/shared/spreadsheet";
import { cellChangesPatch, cellPatches } from "./cell-patch.ts";
import { addWriteGlows, writeGlowMs } from "./sheet-write-glow.tsx";

const options = { id: "book", name: "book", locale: "enUS", appVersion: "1.4.0" };

function snapshot(workbook: Workbook) {
  return workbookToUniver(workbook, options);
}

function budget(cells: Workbook["sheets"][number]["cells"], extra: Partial<Workbook["sheets"][number]> = {}): Workbook {
  return {
    schemaVersion: 1,
    sheets: [
      {
        id: "sheet-1",
        name: "Budget",
        columns: { A: { width: 180 } },
        frozen: { rows: 1, columns: 0 },
        cells,
        ...extra,
      },
    ],
  };
}

describe("cellPatches", () => {
  it("writes only the cells the AI added or changed, so the grid is never rebuilt while it fills", () => {
    const shown = snapshot(budget({ A1: { value: "Item" }, A2: { value: "Rent" }, B2: { value: 1200 } }));
    const next = snapshot(
      budget({
        A1: { value: "Item" },
        A2: { value: "Rent" },
        B2: { value: 1250, style: { numberFormat: "#,##0" } },
        A3: { value: "Total" },
        B3: { formula: "=SUM(B2:B2)", value: 1250 },
      }),
    );
    const patches = cellPatches(shown, next);
    expect(patches).toHaveLength(1);
    const [patch] = patches!;
    expect(patch!.sheetId).toBe("sheet-1");
    expect(patch!.targets).toEqual(["sheet-1!B2", "sheet-1!A3", "sheet-1!B3"]);
    expect(patch!.cleared).toEqual({ 1: { 1: null } });
    expect(patch!.written[1]![1]).toEqual({ v: 1250, t: 2, s: { n: { pattern: "#,##0" } } });
    expect(patch!.written[2]![1]).toEqual({ v: 1250, t: 2, f: "=SUM(B2:B2)" });
  });

  it("clears cells that are gone", () => {
    const shown = snapshot(budget({ A1: { value: "Item" }, A2: { value: "Rent" } }));
    const patches = cellPatches(shown, snapshot(budget({ A1: { value: "Item" } })));
    expect(patches).toEqual([{ sheetId: "sheet-1", cleared: { 1: { 0: null } }, written: {}, targets: [] }]);
  });

  it("leaves a formula alone when only its computed value differs, since the sheet computes it again", () => {
    const shown = snapshot(budget({ B3: { formula: "=SUM(B2:B2)", value: 1250 } }));
    expect(cellPatches(shown, snapshot(budget({ B3: { formula: "=SUM(B2:B2)" } })))).toEqual([]);
    expect(cellPatches(shown, snapshot(budget({ B3: { formula: "=SUM(B2:B3)" } })))?.[0]?.targets).toEqual([
      "sheet-1!B3",
    ]);
  });

  it("returns no patch when nothing changed", () => {
    const shown = snapshot(budget({ A1: { value: "Item" } }));
    expect(cellPatches(shown, snapshot(budget({ A1: { value: "Item" } })))).toEqual([]);
  });

  it("leaves widths, merges and frozen panes to the layout steps and asks for a reload only when the sheets change", () => {
    const shown = snapshot(budget({ A1: { value: "Item" } }));
    expect(cellPatches(shown, snapshot(budget({ A1: { value: "Item" } }, { columns: { A: { width: 200 } } })))).toEqual(
      [],
    );
    expect(cellPatches(shown, snapshot(budget({ A1: { value: "Item" } }, { merges: ["A1:B1"] })))).toEqual([]);
    const twoSheets = budget({ A1: { value: "Item" } });
    twoSheets.sheets.push({ id: "sheet-2", name: "Notes", cells: {} });
    expect(cellPatches(shown, snapshot(twoSheets))).toBeNull();
  });
});

describe("addWriteGlows", () => {
  it("restarts the glow of a cell written again and drops glows that already faded", () => {
    const first = addWriteGlows([], ["sheet-1!A2", "sheet-1!B2"], 1_000);
    expect(first.map((glow) => glow.key)).toEqual(["sheet-1!A2@1000", "sheet-1!B2@1000"]);
    const second = addWriteGlows(first, ["sheet-1!B2"], 1_400);
    expect(second.map((glow) => glow.key)).toEqual(["sheet-1!A2@1000", "sheet-1!B2@1400"]);
    const later = addWriteGlows(second, ["sheet-1!C2"], 1_000 + writeGlowMs);
    expect(later.map((glow) => glow.key)).toEqual(["sheet-1!B2@1400", `sheet-1!C2@${1_000 + writeGlowMs}`]);
  });

  it("keeps at most sixty glows on screen", () => {
    const targets = Array.from({ length: 80 }, (_, index) => `sheet-1!A${index + 1}`);
    const glows = addWriteGlows([], targets, 0);
    expect(glows).toHaveLength(60);
    expect(glows[0]!.target).toBe("sheet-1!A21");
  });
});

describe("cellChangesPatch", () => {
  it("clears each changed cell and writes the ones that still have something, with a glow on each", () => {
    const patch = cellChangesPatch("sheet-1", [
      { address: "B3", cell: { value: 140, style: { bold: true } } },
      { address: "A2", cell: null },
      { address: "C4", cell: { formula: "=B4/$B$5" } },
    ]);
    expect(patch?.cleared).toEqual({ 1: { 0: null }, 2: { 1: null }, 3: { 2: null } });
    expect(patch?.written[2]?.[1]).toMatchObject({ v: 140, s: { bl: 1 } });
    expect(patch?.written[3]?.[2]).toEqual({ f: "=B4/$B$5" });
    expect(patch?.written[1]).toBeUndefined();
    expect(patch?.targets).toHaveLength(3);
  });

  it("has nothing to do when no change has an address", () => {
    expect(cellChangesPatch("sheet-1", [])).toBeNull();
  });
});
