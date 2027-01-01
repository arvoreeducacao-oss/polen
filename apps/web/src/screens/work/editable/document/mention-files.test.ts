import { describe, expect, it } from "vitest";
import type { DriveItem, DriveOpened, DriveSearchResult } from "@polen/shared";
import { namedFiles, recentFiles } from "./mention-files.ts";

function result(id: string, title: string, changes: Partial<DriveItem> = {}, path: string[] = []): DriveSearchResult {
  const item = { id, title, kind: "artifact", artifactKind: "document", ownerId: "ada", ...changes } as DriveItem;
  return { item, snippet: "", path };
}

function opened(itemId: string, title: string, changes: Partial<DriveOpened> = {}): DriveOpened {
  return {
    itemId,
    title,
    kind: "artifact",
    artifactKind: "document",
    parentId: null,
    parentTitle: null,
    owner: false,
    company: false,
    made: false,
    openedAt: "2026-06-01T12:00:00.000Z",
    opens: 1,
    ...changes,
  };
}

const titles = (files: { title: string }[]) => files.map((file) => file.title);

describe("files offered for a name typed after @", () => {
  it("puts the exact name first, then names that start with it, then the ones with its words", () => {
    const found = namedFiles(
      [
        result("file_0001", "Relaunch notes"),
        result("file_0002", "Spring launch"),
        result("file_0003", "Launch plan"),
        result("file_0004", "Launch", { kind: "folder", artifactKind: undefined }),
      ],
      "launch",
      null,
      "ada",
    );
    expect(titles(found)).toEqual(["Launch", "Launch plan", "Spring launch", "Relaunch notes"]);
    expect(found[0]).toMatchObject({ folder: true, category: "folder" });
  });

  it("finds words in any order and ignores accents and case", () => {
    const found = namedFiles([result("file_0001", "Café menu draft")], "menu cafe", null, "ada");
    expect(titles(found)).toEqual(["Café menu draft"]);
  });

  it("leaves out the open document and files that only have the words in their text", () => {
    const found = namedFiles(
      [result("file_0001", "Launch plan"), result("file_0002", "Meeting notes"), result("file_0003", "Launch budget")],
      "launch",
      "file_0001",
      "ada",
    );
    expect(titles(found)).toEqual(["Launch budget"]);
  });

  it("keeps a place for the folder when many files have the name", () => {
    const files = ["1", "2", "3", "4", "5", "6"].map((at) => result(`file_000${at}`, `Launch plan ${at}`));
    const folder = result("folder_0001", "Launch", { kind: "folder", artifactKind: undefined });
    expect(titles(namedFiles([...files, folder], "la", null, "ada"))).toEqual([
      "Launch plan 1",
      "Launch plan 2",
      "Launch plan 3",
      "Launch plan 4",
      "Launch",
    ]);
  });

  it("says where each file is and offers five at most", () => {
    const found = namedFiles(
      [
        result("file_0001", "Launch 1", {}, ["Marketing", "2026"]),
        result("file_0002", "Launch 2"),
        result("file_0003", "Launch 3", { ownerId: "ben" }),
        result("file_0004", "Launch 4"),
        result("file_0005", "Launch 5"),
        result("file_0006", "Launch 6"),
      ],
      "launch",
      null,
      "ada",
    );
    expect(found.map((file) => file.place)).toEqual([{ name: "Marketing / 2026" }, "mine", "shared", "mine", "mine"]);
  });
});

describe("files offered right after @", () => {
  it("lists the last ones opened, without the open document", () => {
    const found = recentFiles(
      [
        opened("file_0001", "Launch plan"),
        opened("file_0002", "Budget", { artifactKind: "spreadsheet", owner: true }),
        opened("file_0003", "Launch", { kind: "folder", artifactKind: null, company: true }),
        opened("file_0004", "Notes", { parentTitle: "Marketing" }),
      ],
      "file_0001",
    );
    expect(found).toEqual([
      { id: "file_0002", title: "Budget", folder: false, category: "spreadsheet", place: "mine" },
      { id: "file_0003", title: "Launch", folder: true, category: "folder", place: "company" },
      { id: "file_0004", title: "Notes", folder: false, category: "document", place: { name: "Marketing" } },
    ]);
  });
});
