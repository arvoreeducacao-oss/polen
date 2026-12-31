import { describe, expect, it } from "vitest";
import { wholeColumns, wholeRows } from "./sheet-shortcuts.ts";

describe("selecting whole lines from the keyboard", () => {
  const picked = { startRow: 1, endRow: 3, startColumn: 2, endColumn: 4 };

  it("widens the picked rows to every column", () => {
    expect(wholeRows(picked, 26)).toEqual({ row: 1, column: 0, rows: 3, columns: 26 });
  });

  it("widens the picked columns to every row", () => {
    expect(wholeColumns(picked, 1000)).toEqual({ row: 0, column: 2, rows: 1000, columns: 3 });
  });
});
