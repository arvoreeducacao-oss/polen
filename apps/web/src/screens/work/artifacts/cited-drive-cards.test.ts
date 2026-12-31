import type { DriveLink } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { citedArtifactIds, citedDriveItemIds } from "./cited-drive-cards.tsx";

function link(kind: DriveLink["kind"], localId: string, itemId: string): DriveLink {
  return {
    kind,
    localId,
    itemId,
    version: 1,
    savedAt: "2026-01-02T03:04:05.000Z",
    includeAttachments: false,
    syncError: null,
  };
}

describe("citedDriveItemIds", () => {
  it("finds each Drive item the answer links to, once", () => {
    const text =
      "See [Plan](/drive/i/item_plan) and [Budget](/drive/i/item_budget?tab=costs). Again: [Plan](/drive/i/item_plan).";
    expect(citedDriveItemIds(text)).toEqual(["item_plan", "item_budget"]);
  });

  it("ignores folders, outside links and bare paths", () => {
    const text = "[Folder](/drive/f/folder_1) [Site](https://northwind.example/drive/i/x) /drive/i/item_plain";
    expect(citedDriveItemIds(text)).toEqual([]);
  });
});

describe("citedArtifactIds", () => {
  const links = [
    link("artifact", "art_plan", "item_plan"),
    link("conversation", "chat_1", "item_chat"),
    link("artifact", "art_budget", "item_budget"),
  ];

  it("maps cited items back to the person's own artifacts", () => {
    expect(citedArtifactIds(["item_plan", "item_budget"], links, new Set())).toEqual(["art_plan", "art_budget"]);
  });

  it("skips items that are not artifacts and artifacts the answer already shows", () => {
    expect(citedArtifactIds(["item_chat", "item_other", "item_plan"], links, new Set(["art_plan"]))).toEqual([]);
  });
});
