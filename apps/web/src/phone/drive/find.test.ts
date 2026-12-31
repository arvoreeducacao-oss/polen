import { describe, expect, it } from "vitest";
import type { DriveItem, DriveSearchResult } from "@polen/shared";
import { driveEntry } from "../../screens/files/my-files.ts";
import { fileOfEntry, type PhoneFile } from "./files.ts";
import { editorsOf, everyFile, filteredFiles, filtersOf, foundInDrive, hasFilter } from "./find.ts";
import { toggled } from "./use-picking.ts";

const me = "person_iara";

const item = (id: string, title: string, changes: Partial<DriveItem> = {}): DriveItem => ({
  id,
  kind: "file",
  title,
  parentId: null,
  ownerId: me,
  editorId: me,
  teamFolder: false,
  currentVersion: 1,
  access: { owner: true, role: null },
  starred: false,
  createdAt: "2026-03-01T10:00:00.000Z",
  updatedAt: "2026-03-02T10:00:00.000Z",
  trashedAt: null,
  ...changes,
});

const none = { category: null, status: null, person: null };
const file = (id: string, title: string, changes?: Partial<DriveItem>): PhoneFile =>
  fileOfEntry(driveEntry(item(id, title, changes), null));

const photo = file("photo", "Stand.png");
const plan = file("plan", "Fair plan", { kind: "page", status: "decided" });
const quote = file("quote", "Quote.pdf", { editorId: "person_dana", editorName: "Dana Reyes" });
const files = [photo, plan, quote];

describe("the filters of the search", () => {
  it("reads the address and ignores what it does not know", () => {
    expect(filtersOf(new URLSearchParams("type=image&status=decided&person=person_dana"))).toEqual({
      category: "image",
      status: "decided",
      person: "person_dana",
    });
    expect(hasFilter(filtersOf(new URLSearchParams("type=song&q=fair")))).toBe(false);
  });

  it("keeps what fits every filter", () => {
    const titles = (filters: Parameters<typeof filteredFiles>[1]) =>
      filteredFiles(files, filters, me).map(({ title }) => title);
    expect(titles({ ...none, category: "image" })).toEqual(["Stand.png"]);
    expect(titles({ ...none, status: "decided" })).toEqual(["Fair plan"]);
    expect(titles({ ...none, person: "person_dana" })).toEqual(["Quote.pdf"]);
    expect(titles({ ...none, category: "image", person: "person_dana" })).toEqual([]);
  });

  it("lists the person first, then the others", () => {
    expect(editorsOf([quote, photo, plan], me).map(({ you, name }) => (you ? "you" : name))).toEqual([
      "you",
      "Dana Reyes",
    ]);
  });

  it("does not guess who changed a file it knows only by its shortcut", () => {
    expect(editorsOf([{ ...quote, item: null }], me)).toEqual([]);
  });
});

describe("what the search finds", () => {
  const result = (found: DriveItem, path: string[] = [], snippet = ""): DriveSearchResult => ({
    item: found,
    path,
    snippet,
  });

  it("puts folders apart and says where each file is", () => {
    const { folders, files: found } = foundInDrive(
      [
        result(item("fair", "Spring fair", { kind: "folder" })),
        result(item("stand", "Stand.png"), ["Events", "Spring fair"], "the stand of the fair"),
        result(item("notes", "Notes.md")),
        result(item("quote", "Quote.pdf", { ownerId: "person_dana" })),
      ],
      me,
    );
    expect(folders.map(({ id }) => id)).toEqual(["fair"]);
    expect(found.map(({ place }) => place)).toEqual([
      { kind: "folder", title: "Spring fair" },
      { kind: "mine" },
      { kind: "shared" },
    ]);
    expect(found.map(({ found: text }) => text)).toEqual(["the stand of the fair", null, null]);
  });

  it("shows once a file that is in more than one list, with all that is known about it", () => {
    const opened: PhoneFile = {
      ...photo,
      item: null,
      at: "2026-03-05T10:00:00.000Z",
      place: { kind: "folder", title: "Spring fair" },
    };
    const [first, ...rest] = everyFile([opened], [photo, plan]);
    expect(first).toMatchObject({ key: photo.key, at: opened.at, place: opened.place });
    expect(first?.item?.id).toBe("photo");
    expect(rest.map(({ title }) => title)).toEqual(["Fair plan"]);
  });
});

describe("the selection", () => {
  it("takes an item in and out", () => {
    const stand = item("stand", "Stand.png");
    const picked = toggled(new Map(), stand);
    expect([...picked.keys()]).toEqual(["stand"]);
    expect(toggled(picked, stand).size).toBe(0);
  });
});
