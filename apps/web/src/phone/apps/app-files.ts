import type { DriveLink, DriveShortcutList } from "@polen/shared";
import { appsView, type AppsFilter, type LibraryApp } from "../../screens/apps/apps-view.ts";
import type { LibraryItem } from "../../screens/files/library.ts";
import { linkedLibrary } from "../../screens/files/my-files.ts";
import { fileOfShortcut, type PhoneFile } from "../drive/files.ts";

export type AppFiles = {
  none: boolean;
  pins: PhoneFile[];
  recent: PhoneFile[];
  frequent: PhoneFile[];
  library: PhoneFile[];
};

export function appFiles(
  shortcuts: DriveShortcutList,
  apps: readonly LibraryApp[],
  local: { items: readonly LibraryItem[]; links: readonly DriveLink[] },
  options: { filter: AppsFilter; query: string },
): AppFiles {
  const { byItemId } = linkedLibrary(local.items, local.links);
  const byKey = new Map(local.items.map((item) => [item.key, item]));
  const view = appsView(shortcuts, apps, options);
  const localOf = (itemId: string) => byItemId.get(itemId) ?? null;
  return {
    none: view.none,
    pins: view.pins.map((pin) => fileOfShortcut(pin, pin.pinnedAt, localOf(pin.itemId))),
    recent: view.recent.map((entry) => fileOfShortcut(entry, entry.openedAt, localOf(entry.itemId))),
    frequent: view.frequent.map((entry) => ({
      ...fileOfShortcut(entry, entry.openedAt, localOf(entry.itemId)),
      opens: entry.opens,
    })),
    library: view.library.map((app) => ({
      key: app.key,
      title: app.title,
      category: "app",
      href: app.href,
      at: app.updatedAt,
      origin: app.made ? "made" : null,
      itemId: app.itemId,
      item: null,
      local: byKey.get(app.key) ?? null,
      place: null,
    })),
  };
}

export function foundApps({ pins, recent, frequent, library }: AppFiles): PhoneFile[] {
  const seen = new Set<string>();
  return [...recent, ...pins, ...frequent, ...library].filter((file) => {
    const id = file.itemId ?? file.key;
    return !seen.has(id) && seen.add(id);
  });
}
