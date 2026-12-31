import { useDriveLinks } from "../drive/api.ts";
import { useLibraryItems } from "../files/library-data.tsx";
import type { LibraryApp } from "./apps-view.ts";

export function useLibraryApps(): { apps: LibraryApp[]; loading: boolean } {
  const library = useLibraryItems("");
  const links = useDriveLinks();
  const driveIds = new Map(
    (links.data ?? []).filter((link) => link.kind === "artifact").map((link) => [link.localId, link.itemId]),
  );
  const apps = library.items.flatMap((item): LibraryApp[] => {
    if (item.type !== "artifact" || item.category !== "app") return [];
    const itemId = driveIds.get(item.id) ?? null;
    return [
      {
        key: item.key,
        itemId,
        title: item.title,
        href: itemId ? `/drive/i/${itemId}` : `/files/${item.id}`,
        made: item.origin === "made",
        updatedAt: item.updatedAt,
      },
    ];
  });
  return { apps, loading: library.loading };
}
