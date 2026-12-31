import { describe, expect, it } from "vitest";
import { menuCounts } from "./sheet-menu-labels.ts";

describe("context menu counts", () => {
  it("counts the rows and columns the menu acts on", () => {
    expect(menuCounts({ startRow: 1, endRow: 4, startColumn: 2, endColumn: 2 })).toEqual({ rows: 4, columns: 1 });
    expect(menuCounts(undefined)).toEqual({ rows: 1, columns: 1 });
  });
});
