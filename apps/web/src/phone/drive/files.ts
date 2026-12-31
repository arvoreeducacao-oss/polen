import type { DriveItem, DriveLink, DriveOpened, DriveShortcut } from "@polen/shared";
import type { LibraryItem, LibraryOrigin } from "../../screens/files/library.ts";
import {
  dateGroupOf,
  dateGroups,
  linkedLibrary,
  unsavedEntries,
  type DateGroup,
  type EntryCategory,
  type FileEntry,
} from "../../screens/files/my-files.ts";
import { shortcutCategory, whereOf } from "../../screens/files/recent.ts";

export type FilePlace = { kind: "folder"; title: string } | { kind: "mine" | "shared" | "company" };

export type PhoneFile = {
  key: string;
  title: string;
  category: EntryCategory;
  href: string;
  at: string;
  origin: LibraryOrigin | null;
  itemId: string | null;
  item: DriveItem | null;
  local: LibraryItem | null;
  place: FilePlace | null;
  found?: string | null;
  opens?: number;
};

export type FileOrder = "date" | "name";

export function fileOfEntry(entry: FileEntry, place: FilePlace | null = null): PhoneFile {
  return {
    key: entry.key,
    title: entry.title,
    category: entry.category,
    href: entry.href,
    at: entry.updatedAt,
    origin: entry.origin,
    itemId: entry.drive?.id ?? null,
    item: entry.drive,
    local: entry.local,
    place,
  };
}

function placeOfShortcut(shortcut: DriveShortcut): FilePlace {
  if (shortcut.parentTitle) return { kind: "folder", title: shortcut.parentTitle };
  const where = whereOf(shortcut);
  return { kind: where === "folder" ? "mine" : where };
}

export function fileOfShortcut(shortcut: DriveShortcut, at: string, local: LibraryItem | null = null): PhoneFile {
  return {
    key: `drive:${shortcut.itemId}`,
    title: shortcut.title,
    category: shortcutCategory(shortcut),
    href: `/drive/i/${shortcut.itemId}`,
    at,
    origin: shortcut.made ? "made" : null,
    itemId: shortcut.itemId,
    item: null,
    local,
    place: placeOfShortcut(shortcut),
  };
}

export function newestFirst(files: readonly PhoneFile[]): PhoneFile[] {
  return [...files].sort((left, right) => right.at.localeCompare(left.at));
}

export function inOrder(files: readonly PhoneFile[], order: FileOrder, locale: string): PhoneFile[] {
  if (order === "date") return newestFirst(files);
  return [...files].sort((left, right) =>
    left.title.localeCompare(right.title, locale, { numeric: true, sensitivity: "base" }),
  );
}

export function recentFiles(
  opened: readonly DriveOpened[],
  library: readonly LibraryItem[],
  links: readonly DriveLink[],
): PhoneFile[] {
  const { byItemId } = linkedLibrary(library, links);
  return newestFirst([
    ...opened.map((entry) => fileOfShortcut(entry, entry.openedAt, byItemId.get(entry.itemId) ?? null)),
    ...unsavedEntries(library, links).map((entry) => fileOfEntry(entry)),
  ]);
}

export type FilesOfDay = { group: DateGroup; files: PhoneFile[] };

export function filesByDay(files: readonly PhoneFile[], now: number): FilesOfDay[] {
  return dateGroups.flatMap((group) => {
    const inside = files.filter((file) => dateGroupOf(file.at, now) === group);
    return inside.length > 0 ? [{ group, files: inside }] : [];
  });
}
