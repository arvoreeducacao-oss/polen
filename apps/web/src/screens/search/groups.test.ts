import { describe, expect, it } from "vitest";
import type { DriveItemKind, DriveLink, DriveOpened, DriveSearchResult, ListedConversation } from "@polen/shared";
import { chatGroups, groupPreview, openedGroups, recentGroups, resultGroups, shownInGroup } from "./groups.ts";
import type { MergedResult } from "./merge.ts";
import { continuesQuery } from "./use-search.ts";

const now = new Date(2026, 11, 10, 15).getTime();
const hoursAgo = (hours: number) => new Date(now - hours * 60 * 60 * 1000).toISOString();

const found = (kind: DriveItemKind, id: string): MergedResult => ({
  source: "drive",
  key: `drive:${id}`,
  drive: { item: { id, kind } } as DriveSearchResult,
});

const chat = (id: string, hours: number, pinned = false) =>
  ({ id, title: id, pinned, updatedAt: hoursAgo(hours) }) as ListedConversation;

const opened = (itemId: string, kind: DriveItemKind, hours: number) =>
  ({ itemId, kind, title: itemId, openedAt: hoursAgo(hours) }) as DriveOpened;

const keysOf = (groups: { id: string; rows: { key: string }[] }[]) =>
  groups.map((group) => [group.id, group.rows.map((row) => row.key)]);

describe("the results of a search", () => {
  it("come in the order of the filters, with folders and pages last", () => {
    const groups = resultGroups([
      found("folder", "1"),
      found("file", "2"),
      found("artifact", "3"),
      found("project", "4"),
    ]);
    expect(groups.map((group) => group.id)).toEqual(["artifact", "project", "file", "more"]);
  });

  it("are cut only when another group follows and a filter shows the rest", () => {
    const shown = (kind: DriveItemKind, grouped: boolean) => {
      const many = Array.from({ length: groupPreview + 1 }, (_, index) => found(kind, String(index)));
      const [group] = resultGroups(many);
      const { results, cut } = shownInGroup(group!, grouped);
      return [results.length, cut];
    };
    expect(shown("file", true)).toEqual([groupPreview, true]);
    expect(shown("file", false)).toEqual([groupPreview + 1, false]);
    expect(shown("folder", true)).toEqual([groupPreview + 1, false]);
  });

  it("stay on the screen only while the person refines the same words", () => {
    expect(continuesQuery("bud", "budget")).toBe(true);
    expect(continuesQuery("budget", "bud")).toBe(true);
    expect(continuesQuery("budget", "trip")).toBe(false);
    expect(continuesQuery("budget", "")).toBe(false);
  });
});

describe("what shows before the person types", () => {
  it("puts the pinned chats first and the others by date", () => {
    expect(keysOf(chatGroups([chat("old", 900, true), chat("new", 1), chat("week", 72)], now))).toEqual([
      ["pinned", ["chat:old"]],
      ["today", ["chat:new"]],
      ["week", ["chat:week"]],
    ]);
  });

  it("mixes the chats with the Drive items the person opened, the latest first", () => {
    const groups = recentGroups([chat("one", 2), chat("two", 30)], [opened("plan", "artifact", 1)], [], now);
    expect(keysOf(groups)).toEqual([
      ["today", ["drive:plan", "chat:one"]],
      ["yesterday", ["chat:two"]],
    ]);
  });

  it("shows a chat saved to the Drive once", () => {
    const links = [{ kind: "conversation", localId: "one", itemId: "saved" }] as DriveLink[];
    expect(keysOf(recentGroups([chat("one", 2)], [opened("saved", "conversation", 1)], links, now))).toEqual([
      ["today", ["chat:one"]],
    ]);
  });

  it("keeps one kind when a filter is on", () => {
    const items = [opened("plan", "artifact", 1), opened("budget", "file", 2)];
    expect(keysOf(openedGroups(items, "file", now))).toEqual([["today", ["drive:budget"]]]);
  });
});
