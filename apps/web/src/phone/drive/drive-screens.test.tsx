import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import type {
  DriveItem,
  DriveOpened,
  DriveSearchResult,
  DriveShortcutList,
  DriveStatus,
  LibraryFile,
} from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { driveKeys } from "../../screens/drive/api.ts";
import { shortcutKeys } from "../../screens/drive/shortcuts.ts";
import { artifactKeys } from "../../screens/work/artifacts/api.ts";
import { PhoneDriveScreen } from "./drive-screen.tsx";
import { PhoneFolderScreen } from "./folder-screen.tsx";
import { PhoneTrashScreen } from "./trash-screen.tsx";

const item = (id: string, title: string, changes: Partial<DriveItem> = {}): DriveItem => ({
  id,
  kind: "file",
  title,
  parentId: null,
  ownerId: "person_iara",
  ownerName: "Iara Teles",
  teamFolder: false,
  currentVersion: 1,
  access: { owner: true, role: null },
  starred: false,
  createdAt: "2026-03-01T10:00:00.000Z",
  updatedAt: "2026-03-02T10:00:00.000Z",
  trashedAt: null,
  ...changes,
});

const opened = (itemId: string, title: string, hour: number): DriveOpened => ({
  itemId,
  title,
  kind: "file",
  artifactKind: null,
  parentId: "folder_fair",
  parentTitle: "Spring fair",
  owner: true,
  company: false,
  made: false,
  openedAt: `2026-03-02T${String(hour).padStart(2, "0")}:00:00.000Z`,
  opens: 1,
});

const fair = item("folder_fair", "Spring fair", { kind: "folder", childCount: 3 });
const events = item("folder_events", "Events team", {
  kind: "folder",
  teamFolder: true,
  teamName: "Events",
  readers: { count: 5, people: [] },
});
const budget = item("item_budget", "Budget.xlsx", { parentId: "folder_fair" });
const quote = item("item_quote", "Quote.pdf", {
  access: { owner: false, role: "viewer" },
  ownerId: "person_dana",
  ownerName: "Dana Reyes",
});

const upload: LibraryFile = {
  id: "file_contract",
  name: "Contract.pdf",
  mime: "application/pdf",
  size: 4096,
  kind: "other",
  origin: "uploaded",
  conversation: null,
  createdAt: "2026-03-01T09:00:00.000Z",
};

type Drive = {
  status: DriveStatus;
  root: DriveItem[];
  team: DriveItem[];
  shared: DriveItem[];
  uploads: LibraryFile[];
  shortcuts: DriveShortcutList;
  trashed: DriveItem[];
  results: DriveSearchResult[];
};

const drive: Drive = {
  status: { state: "ready", person: { id: "person_iara", email: "iara@northwind.example", name: "Iara Teles" } },
  root: [fair],
  team: [events],
  shared: [quote],
  uploads: [upload],
  shortcuts: {
    pins: [],
    recent: [9, 10, 11, 12].map((hour) => opened(`item_${hour}`, `Photo ${hour}.png`, hour)),
    frequent: [],
  },
  trashed: [
    item("item_old", "Old plan.pdf", {
      trashedAt: "2026-01-01T10:00:00.000Z",
      trashedBy: { id: "person_dana", name: "Dana Reyes", picture: null },
    }),
  ],
  results: [
    { item: budget, path: ["Spring fair"], snippet: "" },
    { item: quote, path: [], snippet: "a quote for the fair" },
  ],
};

function render(path: string, changes: Partial<Drive> = {}): string {
  const { status, root, team, shared, uploads, shortcuts, trashed, results } = { ...drive, ...changes };
  const client = new QueryClient();
  client.setQueryData(driveKeys.status, status);
  client.setQueryData(driveKeys.links, []);
  client.setQueryData(driveKeys.list(null), root);
  client.setQueryData(driveKeys.list("folder_fair"), [budget]);
  client.setQueryData(driveKeys.item("folder_fair"), fair);
  client.setQueryData(driveKeys.item("folder_events"), events);
  client.setQueryData(driveKeys.list("folder_events"), []);
  client.setQueryData(driveKeys.teamFolders, { items: team, canCreate: false });
  client.setQueryData([...driveKeys.shared, "", "newest"], shared);
  client.setQueryData(driveKeys.trash, { items: trashed, trashDays: 30 });
  client.setQueryData(shortcutKeys.all, shortcuts);
  client.setQueryData(driveKeys.search("fair", null), { results });
  for (const query of ["", "fair"]) {
    client.setQueryData(["files", query], query ? [] : uploads);
    client.setQueryData([...artifactKeys.all, "library", query], { artifacts: [], fileIds: [] });
  }
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider locale="en">
          <Routes>
            <Route path="files" element={<PhoneDriveScreen />} />
            <Route path="drive/f/:folderId" element={<PhoneFolderScreen />} />
            <Route path="drive/trash" element={<PhoneTrashScreen />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const inOrder = (html: string, words: string[]) => {
  const places = words.map((word) => html.indexOf(word));
  expect(places).not.toContain(-1);
  expect(places).toEqual([...places].sort((a, b) => a - b));
};

describe("the Drive on the phone", () => {
  it("opens on four recent files, then the folders, then what others shared", () => {
    const html = render("/files");
    inOrder(html, [
      "Photo 12.png",
      "Photo 9.png",
      'href="/drive/f/folder_events"',
      'href="/drive/f/folder_fair"',
      "Quote.pdf",
    ]);
    expect(html).not.toContain("Contract.pdf");
    expect(html).toContain('href="/files?in=recent"');
  });

  it("lists every recent file on its own page", () => {
    expect(render("/files?in=recent")).toContain("Contract.pdf");
  });

  it("puts the trash after every folder", () => {
    inOrder(render("/files?in=folders"), [
      "Events team",
      "Spring fair",
      'href="/files?in=mine"',
      'href="/drive/trash"',
    ]);
  });

  it("names who owns what was shared", () => {
    const html = render("/files?in=shared");
    expect(html).toContain("Quote.pdf");
    expect(html).toContain("Dana Reyes");
  });

  it("says who sees a folder above its files", () => {
    inOrder(render("/drive/f/folder_fair"), ["Spring fair", "Budget.xlsx"]);
    expect(render("/drive/f/folder_events")).toContain("all 5 people see and edit everything");
  });

  it("keeps the local files on the page when the Drive is not connected", () => {
    const html = render("/files", { status: { state: "not_connected" } });
    expect(html).toContain("Contract.pdf");
    expect(html).not.toContain("Photo 12.png");
    expect(html).not.toContain("Events team");
  });

  it("lists every file before the first letter of a search", () => {
    const html = render("/files?q=");
    expect(html).toContain("Photo 9.png");
    expect(html).toContain("Contract.pdf");
    expect(html).toContain("Quote.pdf");
  });

  it("marks what the search found and where it is", () => {
    const html = render("/files?q=fair");
    expect(html).toContain("Budget.xlsx");
    expect(html).toMatch(/Spring <\/span><mark[^>]*>fair<\/mark>/);
  });

  it("offers the files a filter put away", () => {
    const some = render("/files?q=fair&type=spreadsheet");
    expect(some).toContain("Budget.xlsx");
    expect(some).not.toContain("Quote.pdf");
    expect(some).toContain("See 2 without the filter");
    expect(render("/files?q=fair&type=video")).toContain("There are 2 files outside the filter.");
  });

  it("counts a folder a filter put away as one more result, never as a file", () => {
    const folder = { item: fair, path: [], snippet: "" };
    const mixed = render("/files?q=fair&type=video", { results: [folder, ...drive.results.slice(0, 1)] });
    expect(mixed).toContain("There is 1 file outside the filter.");
    expect(mixed).toContain("See 2 without the filter");
    const alone = render("/files?q=fair&type=video", { results: [folder] });
    expect(alone).toContain("See 1 without the filter");
    expect(alone).not.toContain("outside the filter");
  });

  it("begins the search of a folder inside it", () => {
    expect(render("/drive/f/folder_fair")).toContain('href="/files?q=&amp;folder=folder_fair"');
    const html = render("/files?q=&folder=folder_fair");
    expect(html).toContain("Budget.xlsx");
    expect(html).not.toContain("Contract.pdf");
    expect(html).toContain("Remove the filter Spring fair");
  });

  it("says when each item leaves the trash for good and who put it there", () => {
    const html = render("/drive/trash");
    expect(html).toContain("Gone for good today");
    expect(html).toContain("deleted by Dana Reyes");
    expect(html).toContain('aria-label="Restore Old plan.pdf"');
    expect(render("/drive/trash", { trashed: [] })).toContain("The trash is empty");
  });

  it("starts empty with a way to begin", () => {
    const html = render("/files", {
      root: [],
      team: [],
      shared: [],
      uploads: [],
      shortcuts: { pins: [], recent: [], frequent: [] },
    });
    expect(html).toContain('href="/new"');
    expect(html).toContain("No folders yet");
  });
});
