import { useMemo } from "react";
import type { DriveItem, DriveMe, DrivePin } from "@polen/shared";
import { useDriveLinks, useDriveList, useDriveShared, useDriveTeamFolders } from "../../screens/drive/api.ts";
import { useDriveGate, type DriveGateState } from "../../screens/drive/drive-gate.tsx";
import { useDriveShortcuts } from "../../screens/drive/shortcuts.ts";
import { useLibraryItems } from "../../screens/files/library-data.tsx";
import { folderEntries, linkedLibrary, localEntry, rootEntries } from "../../screens/files/my-files.ts";
import { fileOfEntry, fileOfShortcut, newestFirst, recentFiles, type PhoneFile } from "./files.ts";

export type DriveFiles = {
  gate: DriveGateState;
  me: DriveMe | null;
  loading: boolean;
  error: unknown;
  retry: () => Promise<{ isError: boolean }>;
  recent: PhoneFile[];
  pins: PhoneFile[];
  mine: PhoneFile[];
  shared: PhoneFile[];
  sharing: { loading: boolean; error: unknown; retry: () => Promise<{ isError: boolean }> };
  folders: { mine: DriveItem[]; team: DriveItem[]; shared: DriveItem[] };
  canCreateTeam: boolean;
};

const nothing: never[] = [];

export function useDriveFiles(): DriveFiles {
  const gate = useDriveGate();
  const ready = gate.state === "ready";
  const library = useLibraryItems("");
  const links = useDriveLinks(ready);
  const root = useDriveList(null, ready);
  const team = useDriveTeamFolders(ready);
  const shortcuts = useDriveShortcuts();
  const shared = useDriveShared(ready);

  const { items } = library;
  const linkList = links.data ?? nothing;
  const rootItems = root.data ?? nothing;
  const opened = ready ? (shortcuts.data?.recent ?? nothing) : nothing;
  const pinned: DrivePin[] = ready ? (shortcuts.data?.pins ?? nothing) : nothing;
  const sharedItems = shared.data ?? nothing;

  const own = useMemo(
    () => (ready ? rootEntries(rootItems, items, linkList) : { folders: [], files: items.map(localEntry) }),
    [ready, rootItems, items, linkList],
  );
  const mine = useMemo(() => newestFirst(own.files.map((entry) => fileOfEntry(entry, { kind: "mine" }))), [own]);
  const recent = useMemo(() => recentFiles(opened, items, linkList), [opened, items, linkList]);
  const pins = useMemo(() => {
    const { byItemId } = linkedLibrary(items, linkList);
    return pinned.map((pin) => fileOfShortcut(pin, pin.pinnedAt, byItemId.get(pin.itemId) ?? null));
  }, [pinned, items, linkList]);
  const others = useMemo(() => {
    const { folders, files } = folderEntries(sharedItems, items, linkList);
    return {
      folders: folders.filter((folder) => !folder.teamFolder),
      files: newestFirst(files.map((entry) => fileOfEntry(entry, { kind: "shared" }))),
    };
  }, [sharedItems, items, linkList]);

  const sources = ready ? [links, root, team, shortcuts] : [];
  return {
    gate,
    me: gate.state === "ready" ? gate.me : null,
    loading: gate.state === "loading" || library.loading || sources.some((source) => source.isLoading),
    error:
      (gate.state === "failed" ? gate.error : null) ??
      library.error ??
      sources.find((source) => source.error)?.error ??
      null,
    retry: async () => {
      library.retry();
      const results = await Promise.all([
        gate.retry(),
        ...sources.filter((source) => source.isError).map((source) => source.refetch()),
      ]);
      return { isError: results.some((result) => result.isError) };
    },
    recent,
    pins,
    mine,
    shared: others.files,
    sharing: { loading: shared.isLoading, error: shared.error, retry: () => shared.refetch() },
    folders: {
      mine: own.folders.filter((folder) => !folder.teamFolder),
      team: team.data?.items ?? nothing,
      shared: others.folders,
    },
    canCreateTeam: team.data?.canCreate ?? false,
  };
}
