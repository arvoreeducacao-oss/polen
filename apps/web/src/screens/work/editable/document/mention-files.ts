import type { DriveOpened, DriveSearchResult } from "@polen/shared";
import { itemCategory, knownCategory, type FileCategory } from "./file-link.ts";
import { searchable } from "./mention-rank.ts";

export type FilePlace = { name: string } | "mine" | "shared" | "company";
export type FileCandidate = {
  id: string;
  title: string;
  folder: boolean;
  category: FileCategory;
  place: FilePlace;
};

const maxFiles = 5;

function titleRank(title: string, query: string): number | null {
  const wanted = searchable(query.trim());
  const name = searchable(title);
  if (name === wanted) return 0;
  if (name.startsWith(wanted)) return 1;
  const starts = name.split(/[\s\p{P}]+/u);
  if (wanted.split(/\s+/).every((word) => starts.some((start) => start.startsWith(word)))) return 2;
  return name.includes(wanted) ? 3 : null;
}

export function namedFiles(
  results: readonly DriveSearchResult[],
  query: string,
  here: string | null,
  selfId: string | null,
): FileCandidate[] {
  const named = results
    .flatMap(({ item, path }) => {
      const rank = item.id === here ? null : titleRank(item.title, query);
      if (rank === null) return [];
      const place: FilePlace =
        path.length > 0 ? { name: path.join(" / ") } : item.ownerId === selfId ? "mine" : "shared";
      const file = {
        id: item.id,
        title: item.title,
        folder: item.kind === "folder",
        category: itemCategory(item),
        place,
      };
      return [{ file, rank }];
    })
    .sort((one, other) => one.rank - other.rank)
    .map(({ file }) => file);
  const shown = named.slice(0, maxFiles);
  const folder = named.find((file) => file.folder);
  return !folder || shown.includes(folder) ? shown : [...shown.slice(0, maxFiles - 1), folder];
}

export function recentFiles(opened: readonly DriveOpened[], here: string | null): FileCandidate[] {
  return opened
    .filter((entry) => entry.itemId !== here)
    .slice(0, maxFiles)
    .map((entry) => ({
      id: entry.itemId,
      title: entry.title,
      folder: entry.kind === "folder",
      category: knownCategory(entry),
      place: entry.parentTitle
        ? { name: entry.parentTitle }
        : entry.owner
          ? "mine"
          : entry.company
            ? "company"
            : "shared",
    }));
}
