import { isDriveApp, type DriveOpened, type DrivePin, type DriveShortcut, type DriveShortcutList } from "@polen/shared";

export const appsFilters = ["all", "mine", "shared", "company"] as const;
export type AppsFilter = (typeof appsFilters)[number];

export const filterLabel = {
  all: "apps.page.filterAll",
  mine: "apps.page.filterMine",
  shared: "apps.page.filterShared",
  company: "apps.page.filterCompany",
} as const;

export const shownRecent = 8;
export const shownLibrary = 12;

export type LibraryApp = {
  key: string;
  itemId: string | null;
  title: string;
  href: string;
  made: boolean;
  updatedAt: string;
};

export type AppsView = {
  none: boolean;
  pins: DrivePin[];
  recent: DriveOpened[];
  frequent: DriveOpened[];
  library: LibraryApp[];
};

function searchKey(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

function matchesQuery(title: string, query: string): boolean {
  return query === "" || searchKey(title).includes(searchKey(query));
}

function matchesFilter(shortcut: Pick<DriveShortcut, "owner" | "company">, filter: AppsFilter): boolean {
  if (filter === "mine") return shortcut.owner;
  if (filter === "shared") return !shortcut.owner;
  if (filter === "company") return shortcut.company;
  return true;
}

export function appsView(
  data: DriveShortcutList,
  library: readonly LibraryApp[],
  options: { filter: AppsFilter; query: string },
): AppsView {
  const pins = data.pins.filter(isDriveApp);
  const recent = data.recent.filter(isDriveApp);
  const frequent = data.frequent.filter(isDriveApp);
  const keep = (shortcut: DriveShortcut) =>
    matchesFilter(shortcut, options.filter) && matchesQuery(shortcut.title, options.query);
  const seen = new Set([...pins, ...recent].map((shortcut) => shortcut.itemId));
  const ownLibrary = options.filter === "all" || options.filter === "mine";
  return {
    none: pins.length + recent.length + frequent.length + library.length === 0,
    pins: pins.filter(keep),
    recent: recent.filter(keep),
    frequent: frequent.filter(keep),
    library: ownLibrary
      ? library.filter((app) => !(app.itemId && seen.has(app.itemId)) && matchesQuery(app.title, options.query))
      : [],
  };
}
