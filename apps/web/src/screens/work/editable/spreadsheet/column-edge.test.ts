import { describe, expect, it } from "vitest";
import { columnEdgeAt, sheetScrollX, type ColumnLayout } from "./column-edge.ts";

const widths = [100, 80, 120, 90, 90, 90];
const layout: ColumnLayout = {
  headerWidth: 46,
  frozenColumns: 0,
  scrollX: 0,
  columnCount: widths.length,
  widthOf: (column) => widths[column] ?? 88,
};

describe("finding the column border under the pointer", () => {
  it("returns the column whose right border is under the pointer", () => {
    expect(columnEdgeAt(146, layout)).toBe(0);
    expect(columnEdgeAt(228, layout)).toBe(1);
    expect(columnEdgeAt(343, layout)).toBe(2);
  });

  it("ignores the middle of a column", () => {
    expect(columnEdgeAt(100, layout)).toBeNull();
    expect(columnEdgeAt(30, layout)).toBeNull();
  });

  it("follows the scroll for columns that are not frozen", () => {
    const scrolled = { ...layout, scrollX: 100 };
    expect(columnEdgeAt(126, scrolled)).toBe(1);
    expect(columnEdgeAt(146, scrolled)).toBeNull();
  });

  it("keeps frozen columns in place and hides what scrolled under them", () => {
    const frozen = { ...layout, frozenColumns: 1, scrollX: 80 };
    expect(columnEdgeAt(146, frozen)).toBe(0);
    expect(columnEdgeAt(266, frozen)).toBe(2);
  });

  it("adds the width of the columns before the first one in view", () => {
    expect(sheetScrollX((column) => widths[column] ?? 88, 2, 15)).toBe(195);
  });
});
