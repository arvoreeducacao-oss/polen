import type { DriveItemKind } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { queryWords, type MergedResult } from "../../screens/search/merge.ts";

export type SearchKind = "all" | "conversation" | "file" | "project" | "artifact" | "archived";

export const searchKinds: readonly { value: SearchKind; label: MessageKey }[] = [
  { value: "all", label: "drive.search.kind.all" },
  { value: "conversation", label: "drive.search.kind.conversation" },
  { value: "file", label: "drive.search.kind.file" },
  { value: "project", label: "drive.search.kind.project" },
  { value: "artifact", label: "drive.search.kind.artifact" },
  { value: "archived", label: "phoneScreens.search.archived" },
];

export function searchKindOf(value: string | null, drive: boolean): SearchKind {
  const kind = searchKinds.find((option) => option.value === value)?.value ?? "all";
  return drive || kind === "conversation" || kind === "archived" ? kind : "all";
}

export function kindsShown(drive: boolean): readonly { value: SearchKind; label: MessageKey }[] {
  return drive ? searchKinds : searchKinds.filter(({ value }) => searchKindOf(value, false) === value);
}

export type ResultGroup = {
  id: "conversation" | "file" | "project" | "artifact" | "more";
  label: MessageKey;
  results: MergedResult[];
};

const groupOfKind: Record<DriveItemKind, ResultGroup["id"]> = {
  conversation: "conversation",
  file: "file",
  artifact: "artifact",
  project: "project",
  folder: "more",
  page: "more",
  screens: "more",
};

const groupLabels: readonly [ResultGroup["id"], MessageKey][] = [
  ["conversation", "drive.search.kind.conversation"],
  ["file", "drive.search.kind.file"],
  ["project", "drive.search.kind.project"],
  ["artifact", "drive.search.kind.artifact"],
  ["more", "phoneScreens.search.more"],
];

export function resultGroups(results: readonly MergedResult[]): ResultGroup[] {
  return groupLabels.flatMap(([id, label]) => {
    const inside = results.filter(
      (result) => (result.source === "local" ? "conversation" : groupOfKind[result.drive.item.kind]) === id,
    );
    return inside.length > 0 ? [{ id, label, results: inside }] : [];
  });
}

export const shortGroup = 3;

export function goesToKind(group: ResultGroup): SearchKind | null {
  return group.id === "more" || group.results.length <= shortGroup ? null : group.id;
}

export function titleMatches(title: string, query: string): boolean {
  const words = queryWords(query);
  if (words.length === 0) return title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const parts = queryWords(title);
  return words.every((word) => parts.some((part) => part.startsWith(word)));
}
