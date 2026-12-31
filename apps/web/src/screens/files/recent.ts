import type { DriveOpened, DriveShortcut } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { artifactCategory } from "./library.ts";
import { categoryFromName, dateGroupOf, dateGroups, type DateGroup, type EntryCategory } from "./my-files.ts";

export const recentKinds = ["all", "app", "document", "spreadsheet", "presentation"] as const;
export type RecentKind = (typeof recentKinds)[number];

export type RecentEntry = { entry: DriveOpened; category: EntryCategory };
export type RecentSection = { group: DateGroup; entries: RecentEntry[] };

export const dateGroupLabel: Record<DateGroup, MessageKey> = {
  today: "files.when.today",
  yesterday: "files.when.yesterday",
  week: "files.when.week",
  month: "files.when.month",
  older: "files.when.older",
};

export function shortcutCategory(shortcut: Pick<DriveShortcut, "kind" | "artifactKind" | "title">): EntryCategory {
  if (shortcut.kind === "artifact" && shortcut.artifactKind) return artifactCategory(shortcut.artifactKind);
  if (shortcut.kind === "conversation") return "conversation";
  if (shortcut.kind === "project") return "project";
  if (shortcut.kind === "page") return "page";
  return categoryFromName(shortcut.title);
}

export function whereOf(
  shortcut: Pick<DriveShortcut, "parentTitle" | "owner" | "company">,
): "folder" | "mine" | "shared" | "company" {
  if (shortcut.parentTitle) return "folder";
  if (shortcut.owner) return "mine";
  return shortcut.company ? "company" : "shared";
}

export function recentSections(recent: readonly DriveOpened[], now: number, kind: RecentKind = "all"): RecentSection[] {
  const byGroup = new Map<DateGroup, RecentEntry[]>();
  for (const entry of recent) {
    const category = shortcutCategory(entry);
    if (kind !== "all" && category !== kind) continue;
    const group = dateGroupOf(entry.openedAt, now);
    byGroup.set(group, [...(byGroup.get(group) ?? []), { entry, category }]);
  }
  return dateGroups.flatMap((group) => {
    const entries = byGroup.get(group);
    return entries ? [{ group, entries }] : [];
  });
}
