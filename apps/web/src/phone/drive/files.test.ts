import { describe, expect, it } from "vitest";
import type { ArtifactSummary, DriveLink, DriveOpened } from "@polen/shared";
import { artifactItem } from "../../screens/files/library.ts";
import { localEntry } from "../../screens/files/my-files.ts";
import { fileOfEntry, fileOfShortcut, filesByDay, inOrder, recentFiles } from "./files.ts";

const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).toISOString();

const opened = (itemId: string, openedAt: string, extra: Partial<DriveOpened> = {}): DriveOpened => ({
  itemId,
  title: "Fair plan",
  kind: "artifact",
  artifactKind: "document",
  parentId: null,
  parentTitle: null,
  owner: true,
  company: false,
  made: false,
  openedAt,
  opens: 1,
  ...extra,
});

const report: ArtifactSummary = {
  id: "art_report",
  title: "Quarterly report",
  kind: "document",
  language: null,
  conversationId: "chat_q3",
  conversationTitle: "Q3 numbers",
  projectId: null,
  latestVersion: 2,
  createdAt: at(10, 9),
  updatedAt: at(16, 12),
};

const saved: DriveLink = {
  kind: "artifact",
  localId: "art_report",
  itemId: "item_report",
  version: 2,
  savedAt: at(16, 12),
  includeAttachments: true,
  syncError: null,
};

const library = [artifactItem(report)];

describe("the files of the phone", () => {
  it("mixes what was opened in the Drive with what is not saved there yet, newest first", () => {
    const files = recentFiles([opened("item_old", at(15, 9)), opened("item_new", at(16, 14))], library, []);
    expect(files.map((file) => file.key)).toEqual(["drive:item_new", "artifact:art_report", "drive:item_old"]);
  });

  it("shows a saved file once, with the chat it came from", () => {
    const files = recentFiles([opened("item_report", at(16, 14))], library, [saved]);
    expect(files).toHaveLength(1);
    expect(files[0]?.local?.chat?.id).toBe("chat_q3");
    expect(files[0]?.href).toBe("/drive/i/item_report");
  });

  it("says where an opened file lives", () => {
    const placeOf = (extra: Partial<DriveOpened>) => fileOfShortcut(opened("item", at(16, 9), extra), at(16, 9)).place;
    expect(placeOf({ parentTitle: "Spring fair" })).toEqual({ kind: "folder", title: "Spring fair" });
    expect(placeOf({})).toEqual({ kind: "mine" });
    expect(placeOf({ owner: false })).toEqual({ kind: "shared" });
    expect(placeOf({ owner: false, company: true })).toEqual({ kind: "company" });
  });

  it("sorts by date or by name, with numbers in their order", () => {
    const files = ["plan 2", "Agenda", "Plan 10"].map((title, index) =>
      fileOfEntry(localEntry(artifactItem({ ...report, id: title, title, updatedAt: at(10 + index, 9) }))),
    );
    expect(inOrder(files, "name", "en").map((file) => file.title)).toEqual(["Agenda", "plan 2", "Plan 10"]);
    expect(inOrder(files, "date", "en").map((file) => file.title)).toEqual(["Plan 10", "Agenda", "plan 2"]);
  });

  it("splits the recent files by day and leaves out the empty days", () => {
    const files = recentFiles([opened("today", at(16, 9)), opened("week", at(12, 9))], [], []);
    const days = filesByDay(files, new Date(2026, 11, 16, 15, 0).getTime());
    expect(days.map(({ group, files: inside }) => [group, inside.length])).toEqual([
      ["today", 1],
      ["week", 1],
    ]);
  });
});
