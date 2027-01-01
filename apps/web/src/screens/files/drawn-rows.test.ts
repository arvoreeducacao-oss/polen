import { describe, expect, it } from "vitest";
import { drawnSections, startOfList } from "./drawn-rows.ts";
import type { EntrySection, EntryStack } from "./my-files.ts";

function section(group: EntrySection["group"], count: number): EntrySection {
  const stacks = Array.from({ length: count }, (_, index): EntryStack => ({
    head: {
      key: `${group}-${index}`,
      title: `Plan ${index}`,
      category: "document",
      chat: null,
      origin: null,
      updatedAt: "2026-11-20T10:00:00.000Z",
      href: `/drive/i/${group}-${index}`,
      local: null,
      drive: null,
    },
    copies: [],
  }));
  return { group, stacks };
}

const drawnCount = (sections: EntrySection[]) => sections.reduce((sum, { stacks }) => sum + stacks.length, 0);

describe("rows drawn of a long list", () => {
  const sections = [section("today", 3), section("week", 10), section("older", 2_000)];

  it("draws only the first rows, in order, across the date groups", () => {
    const drawn = drawnSections(sections, 60);
    expect(drawn.map(({ group, stacks }) => [group, stacks.length])).toEqual([
      ["today", 3],
      ["week", 10],
      ["older", 47],
    ]);
    expect(drawn[2]?.stacks[46]?.head.key).toBe("older-46");
  });

  it("leaves out the title of a group with no row drawn yet", () => {
    expect(drawnSections(sections, 13).map(({ group }) => group)).toEqual(["today", "week"]);
  });

  it("draws no file while the folders above them still fill the rows", () => {
    expect(drawnSections(sections, -40)).toEqual([]);
    expect(drawnSections(sections, 0)).toEqual([]);
  });

  it("draws everything when the list is short, without copying the groups", () => {
    const drawn = drawnSections(sections, 5_000);
    expect(drawnCount(drawn)).toBe(2_013);
    expect(drawn[2]).toBe(sections[2]);
  });
});

describe("where a list starts", () => {
  const left = { place: "/drive/f/plans", rows: 180, top: 4_200 };

  it("returns to the row the person left when they come back to the same list", () => {
    expect(startOfList("/drive/f/plans", left)).toEqual(left);
  });

  it("starts at the top in any other list", () => {
    expect(startOfList("/drive/f/reports", left)).toEqual({ place: "/drive/f/reports", rows: 60, top: 0 });
    expect(startOfList("/files", null).top).toBe(0);
  });
});
