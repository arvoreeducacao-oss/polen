import { describe, expect, it } from "vitest";
import type { ArtifactSummary, DriveItem, DriveLink, LibraryFile } from "@polen/shared";
import { artifactItem, fileItem } from "./library.ts";
import {
  categoryFromName,
  copyKey,
  dateGroupOf,
  driveEntry,
  entryStatuses,
  entryPeople,
  filterEntries,
  localEntry,
  noEntryFilters,
  youPersonId,
  rootEntries,
  sectionsByDate,
  stackCopies,
  unsavedEntries,
} from "./my-files.ts";

const report: ArtifactSummary = {
  id: "art_report",
  title: "Quarterly report",
  kind: "document",
  language: null,
  conversationId: "chat_q3",
  conversationTitle: "Q3 numbers",
  projectId: null,
  latestVersion: 2,
  createdAt: "2026-11-20T10:00:00.000Z",
  updatedAt: "2026-11-27T10:00:00.000Z",
};

const budget: ArtifactSummary = {
  ...report,
  id: "art_budget",
  title: "Team budget",
  kind: "spreadsheet",
  conversationId: "chat_budget",
  conversationTitle: "Budget for 2027",
  updatedAt: "2026-11-25T10:00:00.000Z",
};

const contract: LibraryFile = {
  id: "file_contract",
  name: "Contract.pdf",
  mime: "application/pdf",
  size: 4096,
  kind: "other",
  origin: "uploaded",
  conversation: null,
  createdAt: "2026-11-28T10:00:00.000Z",
};

const library = [artifactItem(report), artifactItem(budget), fileItem(contract)];

function driveItem(id: string, title: string, overrides: Partial<DriveItem> = {}): DriveItem {
  return {
    id,
    kind: "artifact",
    title,
    parentId: null,
    ownerId: "person_iara",
    ownerName: "Iara Teles",
    teamFolder: false,
    currentVersion: 1,
    access: { owner: true, role: "editor" },
    starred: false,
    createdAt: "2026-11-20T10:00:00.000Z",
    updatedAt: "2026-11-27T11:00:00.000Z",
    trashedAt: null,
    ...overrides,
  } as DriveItem;
}

const reportLink: DriveLink = {
  kind: "artifact",
  localId: "art_report",
  itemId: "item_report",
  version: 2,
  savedAt: "2026-11-27T11:00:00.000Z",
  includeAttachments: true,
  syncError: null,
};

const budgetLink: DriveLink = { ...reportLink, localId: "art_budget", itemId: "item_budget" };

describe("rootEntries", () => {
  it("puts folders apart and joins Drive items with the chat they came from", () => {
    const { folders, files } = rootEntries(
      [driveItem("item_report", "Quarterly report"), driveItem("item_board", "Board prep", { kind: "folder" })],
      library,
      [reportLink, budgetLink],
    );
    expect(folders.map((folder) => folder.id)).toEqual(["item_board"]);
    const reportEntry = files.find((entry) => entry.drive?.id === "item_report");
    expect(reportEntry?.chat).toEqual({ id: "chat_q3", title: "Q3 numbers" });
    expect(reportEntry?.category).toBe("document");
    expect(reportEntry?.href).toBe("/drive/i/item_report");
  });

  it("shows files that are not in the Drive yet, but not saved ones that live in a folder", () => {
    const { files } = rootEntries([driveItem("item_report", "Quarterly report")], library, [reportLink, budgetLink]);
    expect(files.map((entry) => entry.title)).toEqual(["Contract.pdf", "Quarterly report"]);
  });
});

describe("unsavedEntries", () => {
  it("lists only the library items without a Drive link", () => {
    expect(unsavedEntries(library, [reportLink]).map((entry) => entry.key)).toEqual([
      "artifact:art_budget",
      "file:file_contract",
    ]);
  });
});

describe("filterEntries", () => {
  const { files } = rootEntries(
    [
      driveItem("item_report", "Quarterly report", {
        readers: { count: 2, people: [{ id: "person_bruna", name: "Bruna Lima" }] },
        editorId: "person_bruna",
        editorName: "Bruna Lima",
      } as Partial<DriveItem>),
    ],
    library,
    [reportLink],
  );

  it("keeps everything with no filter", () => {
    expect(filterEntries(files, noEntryFilters)).toHaveLength(3);
  });

  it("filters by type and by who changed it last", () => {
    expect(filterEntries(files, { ...noEntryFilters, category: "pdf" }).map((entry) => entry.title)).toEqual([
      "Contract.pdf",
    ]);
    expect(filterEntries(files, { ...noEntryFilters, person: "person_bruna" }).map((entry) => entry.title)).toEqual([
      "Quarterly report",
    ]);
    expect(filterEntries(files, { ...noEntryFilters, person: youPersonId })).toHaveLength(2);
    expect(entryPeople(files, "editor", null).map((person) => person.id)).toEqual([youPersonId, "person_bruna"]);
  });

  it("keeps the photo of who changed it last", () => {
    const photo = "https://lh3.googleusercontent.com/a/bruna=s96-c";
    const { files: withPhoto } = rootEntries(
      [
        driveItem("item_report", "Quarterly report", {
          editorId: "person_bruna",
          editorName: "Bruna Lima",
          editorPicture: photo,
        } as Partial<DriveItem>),
      ],
      [],
      [],
    );
    expect(entryPeople(withPhoto, "editor", null)).toEqual([
      { id: "person_bruna", name: "Bruna Lima", you: false, picture: photo },
    ]);
  });
});

describe("copies with the same name", () => {
  const uploaded = (id: string, createdAt: string): LibraryFile => ({
    ...contract,
    id,
    name: "Lessons from the CRM AI - Oct 13.xlsx",
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    kind: "spreadsheet",
    createdAt,
  });
  const made: ArtifactSummary = {
    ...budget,
    id: "art_lessons",
    title: "Lessons from the CRM AI - Oct 13",
    updatedAt: "2026-11-30T15:00:00.000Z",
  };
  const entries = [
    fileItem(uploaded("file_a", "2026-11-30T10:00:00.000Z")),
    artifactItem(made),
    fileItem(uploaded("file_b", "2026-11-30T12:00:00.000Z")),
    artifactItem(report),
  ].map(localEntry);

  it("treats an uploaded spreadsheet and the one made from it as the same name", () => {
    expect(copyKey(entries[0]!)).toBe(copyKey(entries[1]!));
    expect(copyKey(entries[0]!)).not.toBe(copyKey(entries[3]!));
  });

  it("shows the newest copy and keeps the others under it, newest first", () => {
    const stacks = stackCopies(entries);
    expect(stacks.map((stack) => stack.head.key)).toEqual(["artifact:art_lessons", "artifact:art_report"]);
    expect(stacks[0]?.copies.map((entry) => entry.key)).toEqual(["file:file_b", "file:file_a"]);
    expect(stacks[1]?.copies).toEqual([]);
  });

  it("matches names whatever Unicode form their accents use", () => {
    const fromMac = localEntry(
      fileItem({
        ...uploaded("file_mac", "2026-11-30T09:00:00.000Z"),
        name: "Lições de março – 13-out.xlsx".normalize("NFD"),
      }),
    );
    const made2 = localEntry(
      artifactItem({ ...made, id: "art_march", title: "Lições de março - 13-out".normalize("NFC") }),
    );
    expect(copyKey(fromMac)).toBe(copyKey(made2));
  });

  it("never stacks two different kinds that share a name", () => {
    const sameNameDoc = localEntry(artifactItem({ ...made, id: "art_doc", kind: "document" }));
    expect(stackCopies([...entries, sameNameDoc])).toHaveLength(3);
  });
});

describe("date groups", () => {
  const now = new Date(2026, 11, 3, 15, 0).getTime();
  const at = (days: number, hour = 9) => new Date(2026, 11, 3 - days, hour, 0).toISOString();

  it("splits by calendar day, then by the last 7 and 30 days", () => {
    expect(dateGroupOf(at(0, 0), now)).toBe("today");
    expect(dateGroupOf(at(1, 23), now)).toBe("yesterday");
    expect(dateGroupOf(at(1, 0), now)).toBe("yesterday");
    expect(dateGroupOf(at(2), now)).toBe("week");
    expect(dateGroupOf(at(6), now)).toBe("week");
    expect(dateGroupOf(at(7), now)).toBe("month");
    expect(dateGroupOf(at(29), now)).toBe("month");
    expect(dateGroupOf(at(30), now)).toBe("older");
  });

  it("keeps only the groups that have files, in order, with copies stacked", () => {
    const old = localEntry(artifactItem({ ...report, id: "art_old", title: "Old plan", updatedAt: at(40) }));
    const today = localEntry(artifactItem({ ...report, id: "art_new", title: "New plan", updatedAt: at(0) }));
    const todayCopy = localEntry(artifactItem({ ...report, id: "art_new_2", title: "New plan", updatedAt: at(0, 8) }));
    const sections = sectionsByDate([old, todayCopy, today], now);
    expect(sections.map((section) => section.group)).toEqual(["today", "older"]);
    expect(sections[0]?.stacks[0]?.copies.map((entry) => entry.key)).toEqual(["artifact:art_new_2"]);
  });
});

describe("categoryFromName", () => {
  it("reads the type from the extension", () => {
    expect(categoryFromName("Sales.xlsx")).toBe("spreadsheet");
    expect(categoryFromName("logo.PNG")).toBe("image");
    expect(categoryFromName("notes")).toBe("other");
  });
});

describe("pages and status in the lists", () => {
  const page = (id: string, title: string, status: DriveItem["status"]) =>
    driveEntry(driveItem(id, title, { kind: "page", status, statusLabel: status }), null);
  const entries = [
    page("item_plan01", "Rollout plan", "decided"),
    page("item_spec01", "Spec", "in-review"),
    page("item_spec02", "Old spec", "decided"),
    driveEntry(driveItem("item_report", "Quarterly report.html"), null),
  ];

  it("files a page under its own type", () => {
    expect(entries.map((entry) => entry.category)).toEqual(["page", "page", "page", "app"]);
  });

  it("files an artifact under what it is, whatever its name says", () => {
    const typed = (artifactKind: DriveItem["artifactKind"]) =>
      driveEntry(driveItem("item_budget", "Budget", { artifactKind }), null).category;
    expect([typed("spreadsheet"), typed("presentation"), typed("document")]).toEqual([
      "spreadsheet",
      "presentation",
      "document",
    ]);
  });

  it("offers only the statuses present, in their order", () => {
    expect(entryStatuses(entries)).toEqual(["in-review", "decided"]);
    expect(entryStatuses(entries.slice(3))).toEqual([]);
  });

  it("filters by status and leaves items without one out", () => {
    expect(filterEntries(entries, { ...noEntryFilters, status: "decided" }).map((entry) => entry.title)).toEqual([
      "Rollout plan",
      "Old spec",
    ]);
    expect(filterEntries(entries, { ...noEntryFilters, status: "closed" })).toEqual([]);
  });
});
