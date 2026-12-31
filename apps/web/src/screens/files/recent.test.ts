import { describe, expect, it } from "vitest";
import type { DriveOpened } from "@polen/shared";
import { recentSections, shortcutCategory, whereOf } from "./recent.ts";

const opened = (itemId: string, openedAt: string, extra: Partial<DriveOpened> = {}): DriveOpened => ({
  itemId,
  title: "Weekly sales board",
  kind: "artifact",
  artifactKind: "html",
  parentId: null,
  parentTitle: null,
  owner: true,
  company: false,
  made: false,
  openedAt,
  opens: 1,
  ...extra,
});

const now = new Date(2026, 11, 16, 15, 0).getTime();
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).toISOString();

describe("recent files", () => {
  it("names the kind of each opened item the way the Files table does", () => {
    expect(shortcutCategory(opened("item_a", at(16, 9)))).toBe("app");
    expect(shortcutCategory(opened("item_b", at(16, 9), { artifactKind: "markdown" }))).toBe("document");
    expect(
      shortcutCategory(opened("item_c", at(16, 9), { kind: "file", artifactKind: null, title: "plan.xlsx" })),
    ).toBe("spreadsheet");
    expect(shortcutCategory(opened("item_d", at(16, 9), { kind: "page", artifactKind: null }))).toBe("page");
  });

  it("says where each item lives: its folder, the person's files, shared with them or the company", () => {
    expect(whereOf(opened("item_a", at(16, 9), { parentTitle: "Sales" }))).toBe("folder");
    expect(whereOf(opened("item_a", at(16, 9)))).toBe("mine");
    expect(whereOf(opened("item_a", at(16, 9), { owner: false }))).toBe("shared");
    expect(whereOf(opened("item_a", at(16, 9), { owner: false, company: true }))).toBe("company");
  });

  it("groups openings by day and keeps only the chosen kind", () => {
    const recent = [
      opened("item_today", at(16, 14)),
      opened("item_doc", at(16, 10), { artifactKind: "markdown" }),
      opened("item_yesterday", at(15, 9)),
      opened("item_week", at(12, 9)),
    ];
    expect(recentSections(recent, now).map((section) => [section.group, section.entries.length])).toEqual([
      ["today", 2],
      ["yesterday", 1],
      ["week", 1],
    ]);
    expect(
      recentSections(recent, now, "document").flatMap((section) => section.entries.map(({ entry }) => entry.itemId)),
    ).toEqual(["item_doc"]);
  });
});
