import {
  driveStatuses,
  type DriveItem,
  type DriveItemReaders,
  type DriveItemStatus,
  type DriveLink,
} from "@polen/shared";
import {
  artifactCategory,
  fileCategory,
  type LibraryCategory,
  type LibraryChat,
  type LibraryItem,
  type LibraryOrigin,
} from "./library.ts";

export type EntryCategory = LibraryCategory | "conversation" | "project" | "page";
export type DateGroup = "today" | "yesterday" | "week" | "month" | "older";

export type FileEntry = {
  key: string;
  title: string;
  category: EntryCategory;
  chat: LibraryChat | null;
  origin: LibraryOrigin | null;
  updatedAt: string;
  href: string;
  local: LibraryItem | null;
  drive: DriveItem | null;
};

export type EntryFilters = {
  category: EntryCategory | null;
  person: string | null;
  status: DriveItemStatus | null;
};

export type PersonColumn = "editor" | "owner";
export type EntryPerson = { id: string; name: string | null; you: boolean; picture?: string | null };

export type Stack<File> = { head: File; copies: File[] };
export type EntryStack = Stack<FileEntry>;
export type EntrySection = { group: DateGroup; stacks: EntryStack[] };

export const noEntryFilters: EntryFilters = {
  category: null,
  person: null,
  status: null,
};

export const youPersonId = "you";

export const dateGroups: readonly DateGroup[] = ["today", "yesterday", "week", "month", "older"];

const dayMs = 24 * 60 * 60 * 1000;
const fileExtension = /\.(png|jpe?g|gif|webp|svg|pdf|csv|xlsx?|docx?|md|txt|pptx?|html?|json)$/i;

export function readersOf(item: DriveItem | null): DriveItemReaders | null {
  return item?.readers ?? null;
}

export function localKey(kind: string, id: string): string {
  return `${kind}:${id}`;
}

function libraryKey(item: LibraryItem): string {
  return localKey(item.type === "artifact" ? "artifact" : "file", item.id);
}

export function linkedLibrary(
  library: readonly LibraryItem[],
  links: readonly DriveLink[],
): { byItemId: Map<string, LibraryItem>; linked: Set<string> } {
  const byKey = new Map(library.map((item) => [libraryKey(item), item]));
  const byItemId = new Map<string, LibraryItem>();
  const linked = new Set<string>();
  for (const link of links) {
    const key = localKey(link.kind, link.localId);
    linked.add(key);
    const item = byKey.get(key);
    if (item) byItemId.set(link.itemId, item);
  }
  return { byItemId, linked };
}

const extensionCategories: Record<string, LibraryCategory> = {
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  svg: "image",
  pdf: "pdf",
  csv: "spreadsheet",
  xlsx: "spreadsheet",
  xls: "spreadsheet",
  docx: "document",
  doc: "document",
  md: "document",
  txt: "document",
  pptx: "presentation",
  ppt: "presentation",
  html: "app",
};

export function categoryFromName(name: string): LibraryCategory {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  return extensionCategories[extension] ?? fileCategory({ kind: "other", mime: "", name });
}

function driveCategory(item: DriveItem, local: LibraryItem | null): EntryCategory {
  if (local) return local.category;
  if (item.kind === "conversation") return "conversation";
  if (item.kind === "project") return "project";
  if (item.kind === "page") return "page";
  if (item.artifactKind) return artifactCategory(item.artifactKind);
  return categoryFromName(item.title);
}

export function driveEntry(item: DriveItem, local: LibraryItem | null): FileEntry {
  return {
    key: `drive:${item.id}`,
    title: item.title,
    category: driveCategory(item, local),
    chat: local?.chat ?? null,
    origin: local?.origin ?? null,
    updatedAt: item.updatedAt,
    href: item.kind === "folder" ? `/drive/f/${item.id}` : `/drive/i/${item.id}`,
    local,
    drive: item,
  };
}

export function localEntry(item: LibraryItem): FileEntry {
  return {
    key: item.key,
    title: item.title,
    category: item.category,
    chat: item.chat,
    origin: item.origin,
    updatedAt: item.updatedAt,
    href: `/files/${item.id}`,
    local: item,
    drive: null,
  };
}

export function folderEntries(
  items: readonly DriveItem[],
  library: readonly LibraryItem[],
  links: readonly DriveLink[],
): { folders: DriveItem[]; files: FileEntry[] } {
  const { byItemId } = linkedLibrary(library, links);
  const folders: DriveItem[] = [];
  const files: FileEntry[] = [];
  for (const item of items) {
    if (item.kind === "folder") folders.push(item);
    else files.push(driveEntry(item, byItemId.get(item.id) ?? null));
  }
  return { folders, files };
}

export function unsavedEntries(library: readonly LibraryItem[], links: readonly DriveLink[]): FileEntry[] {
  const { linked } = linkedLibrary(library, links);
  return library.filter((item) => !linked.has(libraryKey(item))).map(localEntry);
}

export function sortByUpdated(entries: readonly FileEntry[]): FileEntry[] {
  return [...entries].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export function rootEntries(
  driveItems: readonly DriveItem[],
  library: readonly LibraryItem[],
  links: readonly DriveLink[],
): { folders: DriveItem[]; files: FileEntry[] } {
  const { folders, files } = folderEntries(driveItems, library, links);
  return { folders, files: sortByUpdated([...files, ...unsavedEntries(library, links)]) };
}

export function personOf(
  entry: Pick<FileEntry, "drive">,
  column: PersonColumn,
  meId: string | null,
): EntryPerson | null {
  const item = entry.drive;
  if (!item) return column === "editor" ? { id: youPersonId, name: null, you: true } : null;
  const id = column === "owner" ? item.ownerId : (item.editorId ?? null);
  if (!id) return null;
  const picture = (column === "owner" ? item.ownerPicture : item.editorPicture) ?? null;
  if (id === meId) return { id: youPersonId, name: null, you: true, picture };
  return { id, name: (column === "owner" ? item.ownerName : item.editorName) ?? null, you: false, picture };
}

export function entryPeople(entries: readonly FileEntry[], column: PersonColumn, meId: string | null): EntryPerson[] {
  const people = new Map<string, EntryPerson>();
  for (const entry of entries) {
    const person = personOf(entry, column, meId);
    if (person && !people.has(person.id)) people.set(person.id, person);
  }
  return [...people.values()].sort((left, right) => Number(right.you) - Number(left.you));
}

export function filterEntries(
  entries: readonly FileEntry[],
  filters: EntryFilters,
  people: { column: PersonColumn; meId: string | null } = { column: "editor", meId: null },
): FileEntry[] {
  return entries.filter((entry) => {
    if (filters.category !== null && entry.category !== filters.category) return false;
    if (filters.person !== null && personOf(entry, people.column, people.meId)?.id !== filters.person) return false;
    if (filters.status !== null && entry.drive?.status !== filters.status) return false;
    return true;
  });
}

export function entryCategories(entries: readonly FileEntry[]): EntryCategory[] {
  return [...new Set(entries.map((entry) => entry.category))];
}

export function entryStatuses(entries: readonly FileEntry[]): DriveItemStatus[] {
  const present = new Set(entries.flatMap((entry) => (entry.drive?.status ? [entry.drive.status] : [])));
  return driveStatuses.filter((status) => present.has(status));
}

export function copyKey(entry: Pick<FileEntry, "title" | "category">): string {
  const name = entry.title
    .normalize("NFKC")
    .trim()
    .replace(fileExtension, "")
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/\s+/g, " ")
    .toLocaleLowerCase();
  return `${entry.category}:${name}`;
}

export function stackSame<File extends Pick<FileEntry, "title" | "category">>(files: readonly File[]): Stack<File>[] {
  const stacks = new Map<string, Stack<File>>();
  for (const file of files) {
    const key = copyKey(file);
    const stack = stacks.get(key);
    if (stack) stack.copies.push(file);
    else stacks.set(key, { head: file, copies: [] });
  }
  return [...stacks.values()];
}

export function stackCopies(entries: readonly FileEntry[]): EntryStack[] {
  return stackSame(sortByUpdated(entries));
}

function startOfDay(now: number): number {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

export function dateGroupOf(updatedAt: string, now: number): DateGroup {
  const at = Date.parse(updatedAt);
  const today = startOfDay(now);
  if (at >= today) return "today";
  if (at >= startOfDay(today - 1)) return "yesterday";
  if (at >= today - 6 * dayMs) return "week";
  if (at >= today - 29 * dayMs) return "month";
  return "older";
}

export function sectionsByDate(entries: readonly FileEntry[], now: number): EntrySection[] {
  const byGroup = new Map<DateGroup, EntryStack[]>();
  for (const stack of stackCopies(entries)) {
    const group = dateGroupOf(stack.head.updatedAt, now);
    byGroup.set(group, [...(byGroup.get(group) ?? []), stack]);
  }
  return dateGroups.flatMap((group) => {
    const stacks = byGroup.get(group);
    return stacks ? [{ group, stacks }] : [];
  });
}
