import { describe, expect, it } from "vitest";
import {
  cellAddress,
  columnIndex,
  columnLetters,
  parseCell,
  parseColumnSpan,
  parseRange,
  rangeAddress,
  rangesOverlap,
  splitSheetQualifiedRange,
} from "./address.ts";

describe("columns", () => {
  it("turns letters into a zero-based index and back", () => {
    for (const [letters, index] of [
      ["A", 0],
      ["Z", 25],
      ["AA", 26],
      ["AZ", 51],
      ["XFD", 16_383],
    ] as const) {
      expect(columnIndex(letters)).toBe(index);
      expect(columnLetters(index)).toBe(letters);
    }
  });

  it("refuses columns past XFD", () => {
    expect(columnIndex("XFE")).toBeNull();
    expect(columnIndex("ZZZ")).toBeNull();
  });
});

describe("parseCell", () => {
  it("reads plain, lowercase and absolute addresses", () => {
    expect(parseCell("B3")).toEqual({ row: 2, column: 1 });
    expect(parseCell("b3")).toEqual({ row: 2, column: 1 });
    expect(parseCell("$B$3")).toEqual({ row: 2, column: 1 });
  });

  it("refuses rows out of the sheet and junk", () => {
    expect(parseCell("A0")).toBeNull();
    expect(parseCell("A1048577")).toBeNull();
    expect(parseCell("3B")).toBeNull();
    expect(parseCell("")).toBeNull();
  });

  it("writes an address back", () => {
    expect(cellAddress({ row: 8, column: 5 })).toBe("F9");
  });
});

describe("parseRange", () => {
  it("normalizes corners in any order", () => {
    const range = parseRange("E8:B3");
    expect(range).toEqual({ start: { row: 2, column: 1 }, end: { row: 7, column: 4 } });
    expect(rangeAddress(range!)).toBe("B3:E8");
  });

  it("reads one cell as a one-cell range", () => {
    expect(rangeAddress(parseRange("C4")!)).toBe("C4");
  });

  it("refuses three-part ranges", () => {
    expect(parseRange("A1:B2:C3")).toBeNull();
  });

  it("detects overlap", () => {
    expect(rangesOverlap(parseRange("A1:B2")!, parseRange("B2:C3")!)).toBe(true);
    expect(rangesOverlap(parseRange("A1:B2")!, parseRange("C1:D2")!)).toBe(false);
  });
});

describe("parseColumnSpan", () => {
  it("reads one column or a span", () => {
    expect(parseColumnSpan("C")).toEqual({ first: 2, last: 2 });
    expect(parseColumnSpan("D:A")).toEqual({ first: 0, last: 3 });
    expect(parseColumnSpan("A1")).toBeNull();
  });
});

describe("splitSheetQualifiedRange", () => {
  it("splits bare and quoted sheet names", () => {
    expect(splitSheetQualifiedRange("Assumptions!B2")).toEqual({ sheet: "Assumptions", range: "B2" });
    expect(splitSheetQualifiedRange("'By region'!B3:E8")).toEqual({ sheet: "By region", range: "B3:E8" });
    expect(splitSheetQualifiedRange("'Iara''s plan'!A1")).toEqual({ sheet: "Iara's plan", range: "A1" });
    expect(splitSheetQualifiedRange("B3")).toEqual({ sheet: null, range: "B3" });
  });
});
