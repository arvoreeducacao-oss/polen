import type { DriveManifest } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { warmTargetOf } from "./warm-item.ts";
import { itemsLinkedIn } from "./warm-version.ts";

const origin = "https://polen.northwind.example.com";

describe("what a link warms before the click", () => {
  it("reads the item or the folder out of a Drive link", () => {
    expect(warmTargetOf("/drive/i/item_plan01?tab=document", origin)).toEqual({ place: "item", id: "item_plan01" });
    expect(warmTargetOf(`${origin}/drive/f/folder_launch`, origin)).toEqual({ place: "folder", id: "folder_launch" });
  });

  it("leaves every other link alone", () => {
    expect(warmTargetOf("/files", origin)).toBeNull();
    expect(warmTargetOf("https://elsewhere.example.com/drive/i/item_plan01", origin)).toBeNull();
    expect(warmTargetOf("mailto:ada@northwind.example.com", origin)).toBeNull();
  });
});

describe("the items a page opens inside itself", () => {
  const version = (number: number, url: string) => ({
    number,
    itemVersion: number,
    content: { type: "link" as const, url, title: "Launch" },
    label: null,
    authorId: "person_ada0",
    createdAt: "2026-11-27T10:00:00.000Z",
  });

  it("lists each linked item of this Drive once, from the newest version of each tab", () => {
    const page: DriveManifest = {
      kind: "page",
      tabs: {
        document: [version(1, `${origin}/drive/i/item_old001`), version(2, `${origin}/drive/i/item_doc001`)],
        screens: [version(3, `${origin}/drive/i/item_doc001`)],
        plan: [version(4, "https://elsewhere.example.com/drive/i/item_far001")],
      },
    };
    expect(itemsLinkedIn(page, origin)).toEqual(["item_doc001"]);
  });

  it("finds nothing outside a page", () => {
    expect(itemsLinkedIn({ kind: "folder" } as unknown as DriveManifest, origin)).toEqual([]);
  });
});
