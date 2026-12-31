import { describe, expect, it } from "vitest";
import type { DriveItemKind, DriveSearchResult } from "@polen/shared";
import type { MergedResult } from "../../screens/search/merge.ts";
import { goesToKind, kindsShown, resultGroups, searchKindOf, titleMatches } from "./groups.ts";

function drive(kind: DriveItemKind, id: string): MergedResult {
  return { source: "drive", key: `drive:${id}`, drive: { item: { id, kind } } as DriveSearchResult };
}

const chat = {
  source: "local",
  key: "local:chat_1",
  local: { conversation: { id: "chat_1" }, snippet: null },
} as MergedResult;

describe("the kinds of a phone search", () => {
  it("offers only the chats when there is no Drive", () => {
    expect(kindsShown(true)).toHaveLength(6);
    expect(kindsShown(false).map(({ value }) => value)).toEqual(["all", "conversation", "archived"]);
    expect(searchKindOf("project", false)).toBe("all");
    expect(searchKindOf("project", true)).toBe("project");
    expect(searchKindOf("folder", true)).toBe("all");
  });

  it("puts the person's chats and the shared ones together, and pages and folders last", () => {
    const groups = resultGroups([
      drive("page", "p1"),
      drive("artifact", "a1"),
      chat,
      drive("conversation", "c1"),
      drive("folder", "f1"),
    ]);
    expect(groups.map((group) => [group.id, group.results.length])).toEqual([
      ["conversation", 2],
      ["artifact", 1],
      ["more", 2],
    ]);
  });

  it("goes to the whole kind only when something is left out", () => {
    const [few] = resultGroups([drive("file", "1"), drive("file", "2"), drive("file", "3")]);
    const [many] = resultGroups([drive("file", "1"), drive("file", "2"), drive("file", "3"), drive("file", "4")]);
    const [folders] = resultGroups(["1", "2", "3", "4"].map((id) => drive("folder", id)));
    expect(few && goesToKind(few)).toBeNull();
    expect(many && goesToKind(many)).toBe("file");
    expect(folders && goesToKind(folders)).toBeNull();
  });
});

describe("the archived chats of a phone search", () => {
  it("matches the start of each word, without accents or case", () => {
    expect(titleMatches("Orçamento da Feira de Abril", "abril orca")).toBe(true);
    expect(titleMatches("Orçamento da Feira de Abril", "maio")).toBe(false);
    expect(titleMatches("Orçamento da Feira de Abril", "")).toBe(true);
  });

  it("looks for the signs themselves when the search has no word", () => {
    expect(titleMatches("What changed?", "?")).toBe(true);
    expect(titleMatches("What changed", "?")).toBe(false);
  });
});
