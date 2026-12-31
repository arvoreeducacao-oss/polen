import { describe, expect, it } from "vitest";
import type { DriveItem } from "@polen/shared";
import { itemRights } from "./item-rights.ts";

const item = (changes: Partial<DriveItem> = {}): DriveItem => ({
  id: "item_plan",
  kind: "file",
  title: "Plan.pdf",
  parentId: null,
  ownerId: "person_iara",
  teamFolder: false,
  currentVersion: 1,
  access: { owner: true, role: null },
  starred: false,
  createdAt: "2026-11-20T10:00:00.000Z",
  updatedAt: "2026-11-27T11:00:00.000Z",
  trashedAt: null,
  ...changes,
});

describe("what a person can do with a Drive item", () => {
  it("lets the owner do everything", () => {
    expect(itemRights(item())).toEqual({ share: true, rename: true, move: true, trash: true, pin: true });
  });

  it("keeps the trash for the owner when the person only edits", () => {
    expect(itemRights(item({ access: { owner: false, role: "editor" } }))).toEqual({
      share: true,
      rename: true,
      move: true,
      trash: false,
      pin: true,
    });
  });

  it("leaves a reader with the pin", () => {
    expect(itemRights(item({ access: { owner: false, role: "viewer" } }))).toEqual({
      share: false,
      rename: false,
      move: false,
      trash: false,
      pin: true,
    });
  });

  it("does not move a team folder, nor move or delete an item on legal hold", () => {
    expect(itemRights(item({ kind: "folder", teamFolder: true })).move).toBe(false);
    expect(itemRights(item({ held: true }))).toMatchObject({ move: false, trash: false, rename: true });
  });

  it("pins files only, and never one from the trash", () => {
    expect(itemRights(item({ kind: "folder" })).pin).toBe(false);
    expect(itemRights(item({ trashedAt: "2026-11-28T10:00:00.000Z" })).pin).toBe(false);
  });
});
