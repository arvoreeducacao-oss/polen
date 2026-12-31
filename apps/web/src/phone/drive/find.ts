import { driveStatuses, type DriveItem, type DriveItemStatus, type DriveSearchResult } from "@polen/shared";
import { libraryCategories } from "../../screens/files/library.ts";
import { driveEntry, personOf, type EntryCategory, type EntryPerson } from "../../screens/files/my-files.ts";
import { fileOfEntry, newestFirst, type FilePlace, type PhoneFile } from "./files.ts";

export type FindFilters = {
  category: EntryCategory | null;
  status: DriveItemStatus | null;
  person: string | null;
};

export const findCategories: readonly EntryCategory[] = [
  ...libraryCategories,
  "page",
  "conversation",
  "project",
  "other",
];

export const filterParams = { category: "type", status: "status", person: "person" } as const satisfies Record<
  keyof FindFilters,
  string
>;

export const folderParam = "folder";

export function filtersOf(params: URLSearchParams): FindFilters {
  return {
    category: findCategories.find((category) => category === params.get(filterParams.category)) ?? null,
    status: driveStatuses.find((status) => status === params.get(filterParams.status)) ?? null,
    person: params.get(filterParams.person),
  };
}

export function hasFilter(filters: FindFilters): boolean {
  return Object.values(filters).some((value) => value !== null);
}

function editorOf(file: PhoneFile, meId: string | null): EntryPerson | null {
  if (file.itemId && !file.item) return null;
  return personOf({ drive: file.item }, "editor", meId);
}

export function filteredFiles(
  files: readonly PhoneFile[],
  { category, status, person }: FindFilters,
  meId: string | null,
): PhoneFile[] {
  return files.filter(
    (file) =>
      (category === null || file.category === category) &&
      (status === null || file.item?.status === status) &&
      (person === null || editorOf(file, meId)?.id === person),
  );
}

export function editorsOf(files: readonly PhoneFile[], meId: string | null): EntryPerson[] {
  const people = new Map<string, EntryPerson>();
  for (const file of files) {
    const person = editorOf(file, meId);
    if (person && !people.has(person.id)) people.set(person.id, person);
  }
  return [...people.values()].sort((left, right) => Number(right.you) - Number(left.you));
}

function placeOfResult({ item, path }: DriveSearchResult, meId: string): FilePlace {
  const folder = path.at(-1);
  if (folder) return { kind: "folder", title: folder };
  return { kind: item.ownerId === meId ? "mine" : "shared" };
}

export function foundInDrive(
  results: readonly DriveSearchResult[],
  meId: string,
): { folders: DriveItem[]; files: PhoneFile[] } {
  const inside = (kind: "folder" | "file") =>
    results.filter(({ item }) => (item.kind === "folder" ? "folder" : "file") === kind);
  return {
    folders: inside("folder").map(({ item }) => item),
    files: inside("file").map((result) => ({
      ...fileOfEntry(driveEntry(result.item, null), placeOfResult(result, meId)),
      found: result.snippet || null,
    })),
  };
}

export function everyFile(...lists: readonly (readonly PhoneFile[])[]): PhoneFile[] {
  const files = new Map<string, PhoneFile>();
  for (const file of lists.flat()) {
    const known = files.get(file.key);
    files.set(
      file.key,
      known
        ? {
            ...known,
            item: known.item ?? file.item,
            local: known.local ?? file.local,
            place: known.place ?? file.place,
            at: known.at > file.at ? known.at : file.at,
          }
        : file,
    );
  }
  return newestFirst([...files.values()]);
}
