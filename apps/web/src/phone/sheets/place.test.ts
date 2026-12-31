import { describe, expect, it } from "vitest";
import { addressOf, movedPlace } from "./place.ts";

const place = { sheetId: "sales", row: 5, column: 2 };
const change = { type: "insert", axis: "rows", sheetId: "sales", start: 2, count: 3 } as const;

describe("the cell someone writes in", () => {
  it("moves with rows and columns that others insert before it", () => {
    expect(movedPlace(place, change)).toEqual({ ...place, row: 8 });
    expect(movedPlace(place, { ...change, axis: "columns" })).toEqual({ ...place, column: 5 });
    expect(movedPlace(place, { ...change, start: 6 })).toBe(place);
    expect(movedPlace(place, { ...change, sheetId: "costs" })).toBe(place);
  });

  it("moves up when rows before it go away, and is gone with its own row", () => {
    expect(movedPlace(place, { ...change, type: "remove" })).toEqual({ ...place, row: 2 });
    expect(movedPlace(place, { ...change, type: "remove", start: 4 })).toBeNull();
  });

  it("has the address people read", () => {
    expect(addressOf({ startRow: 2, endRow: 2, startColumn: 3, endColumn: 3 })).toBe("D3");
    expect(addressOf({ startRow: 1, endRow: 8, startColumn: 1, endColumn: 1 })).toBe("B2:B9");
  });
});
