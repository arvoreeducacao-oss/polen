import { describe, expect, it } from "vitest";
import { groupedLayout, groupedTableStyle, groupHeaderSpace, groupHeaderTops } from "./table-groups.ts";
import type { RowGroup } from "./table-view.ts";

const group = (key: string, shown: number[], collapsed = false): RowGroup => ({ key, option: null, shown, collapsed });

describe("groupedLayout", () => {
  it("orders the rows by group and opens a gap above each group", () => {
    const layout = groupedLayout(1, [group("new", [3]), group("doing", [1, 4]), group("done", [2])]);
    expect(layout.order).toEqual([0, 3, 1, 4, 2]);
    expect(layout.leads).toEqual([
      { row: 3, gap: groupHeaderSpace },
      { row: 1, gap: groupHeaderSpace },
      { row: 2, gap: groupHeaderSpace },
    ]);
    expect(layout.trailingGap).toBe(0);
  });

  it("hides closed groups and carries their gap to the next open group or the end", () => {
    const layout = groupedLayout(1, [
      group("new", [3], true),
      group("empty", []),
      group("doing", [1]),
      group("done", [2], true),
    ]);
    expect(layout.order).toEqual([0, 1]);
    expect(layout.hidden).toEqual([3, 2]);
    expect(layout.leads).toEqual([{ row: 1, gap: groupHeaderSpace * 3 }]);
    expect(layout.trailingGap).toBe(groupHeaderSpace);
  });
});

describe("groupedTableStyle", () => {
  it("lays every row on the measured columns and orders it", () => {
    const style = groupedTableStyle(".t", [200, 120], groupedLayout(1, [group("a", [2]), group("b", [1])]));
    expect(style).toContain("grid-template-columns:200px 120px");
    expect(style).toContain(".t > tbody > tr:nth-child(3){order:1}");
    expect(style).toContain(`.t > tbody > tr:nth-child(2){margin-top:${groupHeaderSpace}px}`);
    expect(style).toContain("width:320px");
  });
});

describe("groupHeaderTops", () => {
  it("places each header under the last row of the group before it", () => {
    const bottoms: Record<number, number> = { 1: 140, 2: 220 };
    const tops = groupHeaderTops(
      60,
      [group("a", [1]), group("b", [], true), group("c", [2])],
      (row) => bottoms[row] ?? null,
    );
    expect(tops).toEqual([
      { key: "a", top: 60 },
      { key: "b", top: 140 },
      { key: "c", top: 140 + groupHeaderSpace },
    ]);
  });
});
