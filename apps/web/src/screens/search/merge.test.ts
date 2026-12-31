import { describe, expect, it } from "vitest";
import type { Conversation, DriveLink, DriveSearchResult } from "@polen/shared";
import { highlightParts, mergeResults, queryWords } from "./merge.ts";

const conversation = (id: string) => ({ id, title: id, updatedAt: "2026-11-25T12:00:00.000Z" }) as Conversation;

const driveResult = (id: string): DriveSearchResult => ({
  item: {
    id,
    kind: "conversation",
    title: id,
    parentId: null,
    ownerId: "person_00001",
    teamFolder: false,
    currentVersion: 1,
    access: { owner: true, role: null },
    starred: false,
    createdAt: "2026-11-25T12:00:00.000Z",
    updatedAt: "2026-11-25T12:00:00.000Z",
    trashedAt: null,
  },
  snippet: "",
  path: [],
});

const link = (localId: string, itemId: string): DriveLink => ({
  kind: "conversation",
  localId,
  itemId,
  version: 1,
  savedAt: "2026-11-25T12:00:00.000Z",
  includeAttachments: true,
  syncError: null,
});

describe("merged search results", () => {
  it("alternates the Drive and this Pólen, and shows a saved chat once, as the local one", () => {
    const merged = mergeResults(
      [
        { conversation: conversation("chat_a"), snippet: null },
        { conversation: conversation("chat_b"), snippet: null },
      ],
      [driveResult("item_saved_a"), driveResult("item_other1"), driveResult("item_other2")],
      [link("chat_a", "item_saved_a")],
    );
    expect(merged.map((result) => result.key)).toEqual([
      "drive:item_other1",
      "local:chat_a",
      "drive:item_other2",
      "local:chat_b",
    ]);
  });
});

describe("highlighted words", () => {
  it("marks word starts, ignoring case and accents, in the original text", () => {
    const words = queryWords("Resume CAFE");
    expect(words).toEqual(["resume", "cafe"]);
    expect(highlightParts("Café résumé review, not a precafe", words)).toEqual([
      { text: "Café", match: true },
      { text: " ", match: false },
      { text: "résumé", match: true },
      { text: " review, not a precafe", match: false },
    ]);
    expect(highlightParts("Nothing here", [])).toEqual([{ text: "Nothing here", match: false }]);
  });
});
