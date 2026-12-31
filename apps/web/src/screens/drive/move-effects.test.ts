import { describe, expect, it } from "vitest";
import type { DriveItem, DriveItemReaders } from "@polen/shared";
import { translate, translatePlural } from "@polen/shared/i18n";
import type { Words } from "../files/folder-line.ts";
import { moveEffects } from "./move-effects.ts";

const words: Words = {
  t: (key, vars) => translate("en", key, vars),
  plural: (base, count, vars) => translatePlural("en", base, count, vars),
};

const effectsOn = (changes: Partial<DriveItem> & { readers?: DriveItemReaders }): [string, string | null][] => {
  const folder: DriveItem = {
    id: "folder_fair",
    kind: "folder",
    title: "Spring fair",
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
  };
  return moveEffects({ id: folder.id, title: folder.title, folder }, words).map(({ title, detail }) => [title, detail]);
};

describe("who sees an item after it moves", () => {
  it("says the root keeps the direct access", () => {
    expect(moveEffects({ id: null, title: "My files", folder: null }, words).map(({ key }) => key)).toEqual(["root"]);
  });

  it("says a private folder is private", () => {
    expect(effectsOn({})).toEqual([["It goes into a folder only you see", null]]);
  });

  it("counts the people of a shared folder and of a team", () => {
    expect(effectsOn({ readers: { count: 2, people: [] } })).toEqual([
      ["Whoever sees “Spring fair” can see it too", "You and 2 more"],
    ]);
    expect(effectsOn({ teamFolder: true, teamName: "Events", readers: { count: 5, people: [] } })).toEqual([
      ["Events can see and edit it", "5 people"],
    ]);
  });

  it("names the team and the company when both see it", () => {
    expect(
      effectsOn({
        teamFolder: true,
        teamName: "Events",
        readers: { count: 5, company: true, companyRole: "commenter", people: [] },
      }),
    ).toEqual([
      ["Events can see and edit it", null],
      ["Everyone at the company can see and comment on it", null],
    ]);
  });
});
