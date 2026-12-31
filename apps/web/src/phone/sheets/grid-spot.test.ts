import { describe, expect, it } from "vitest";
import { aroundMerges, pullAt, rangeBetween, scrollToShow, spotAt, type GridShape } from "./grid-spot.ts";

const shape = (change: { zoom?: number; frozen?: number; scroll?: number; hidden?: number } = {}): GridShape => {
  const { zoom = 1, frozen = 0, scroll = 0, hidden = -1 } = change;
  return {
    zoom,
    rows: { header: 20, frozen, scroll, count: 100, sizeOf: (row) => (row === hidden ? 0 : 24) },
    columns: { header: 46, frozen, scroll: 0, count: 26, sizeOf: () => 100 },
  };
};

describe("the cell under a finger", () => {
  it("finds the row and the column, and no line on the headers", () => {
    expect(spotAt({ x: 60, y: 30 }, shape())).toEqual({ row: 0, column: 0 });
    expect(spotAt({ x: 150, y: 70 }, shape())).toEqual({ row: 2, column: 1 });
    expect(spotAt({ x: 10, y: 70 }, shape())).toEqual({ row: 2, column: null });
    expect(spotAt({ x: 150, y: 5 }, shape())).toEqual({ row: null, column: 1 });
  });

  it("follows the zoom and the scroll", () => {
    expect(spotAt({ x: 150 * 1.25, y: 70 * 1.25 }, shape({ zoom: 1.25 }))).toEqual({ row: 2, column: 1 });
    expect(spotAt({ x: 60, y: 30 }, shape({ scroll: 240 }))).toEqual({ row: 10, column: 0 });
  });

  it("keeps the frozen rows in place while the others move under them", () => {
    expect(spotAt({ x: 60, y: 30 }, shape({ frozen: 1, scroll: 240 }))).toEqual({ row: 0, column: 0 });
    expect(spotAt({ x: 160, y: 50 }, shape({ frozen: 1, scroll: 240 })).row).toBe(11);
  });

  it("skips a hidden row", () => {
    expect(spotAt({ x: 60, y: 50 }, shape({ hidden: 1 })).row).toBe(2);
  });
});

describe("a chosen range", () => {
  const limits = { rows: 100, columns: 26 };

  it("goes from one corner to the other, in any direction", () => {
    const range = { startRow: 1, endRow: 4, startColumn: 1, endColumn: 2 };
    expect(rangeBetween({ row: 1, column: 1 }, { row: 4, column: 2 }, limits)).toEqual(range);
    expect(rangeBetween({ row: 4, column: 2 }, { row: 1, column: 1 }, limits)).toEqual(range);
  });

  it("takes the whole row or column from a header", () => {
    expect(rangeBetween({ row: 3, column: null }, { row: 3, column: null }, limits)).toEqual({
      startRow: 3,
      endRow: 3,
      startColumn: 0,
      endColumn: 25,
    });
    expect(rangeBetween({ row: null, column: 2 }, { row: 7, column: 4 }, limits)).toEqual({
      startRow: 0,
      endRow: 99,
      startColumn: 2,
      endColumn: 4,
    });
  });

  it("grows around every merged cell it touches", () => {
    const merges = [
      { startRow: 0, endRow: 0, startColumn: 1, endColumn: 3 },
      { startRow: 0, endRow: 2, startColumn: 3, endColumn: 3 },
    ];
    const touching = (range: (typeof merges)[number]) =>
      merges.filter(
        (merge) =>
          merge.startRow <= range.endRow &&
          merge.endRow >= range.startRow &&
          merge.startColumn <= range.endColumn &&
          merge.endColumn >= range.startColumn,
      );
    expect(aroundMerges({ startRow: 0, endRow: 0, startColumn: 1, endColumn: 1 }, touching)).toEqual({
      startRow: 0,
      endRow: 2,
      startColumn: 1,
      endColumn: 3,
    });
  });
});

describe("keeping a place in sight", () => {
  const room = { from: 20, to: 220 };

  it("moves only what is missing", () => {
    expect(scrollToShow({ start: 100, size: 24 }, room)).toBe(0);
    expect(scrollToShow({ start: 210, size: 24 }, room)).toBe(14);
    expect(scrollToShow({ start: 5, size: 24 }, room)).toBe(-15);
  });

  it("shows the start of a line that is larger than the room", () => {
    expect(scrollToShow({ start: 60, size: 400 }, room)).toBe(40);
  });

  it("pulls the grid when a finger that marks reaches an edge", () => {
    expect(pullAt(120, room)).toBe(0);
    expect(pullAt(20, room)).toBeCloseTo(-0.7);
    expect(pullAt(300, room)).toBeCloseTo(0.7);
    expect(pullAt(198, room)).toBeGreaterThan(0);
  });
});
