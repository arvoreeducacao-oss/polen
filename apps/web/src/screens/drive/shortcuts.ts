import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import type { DriveItem, DrivePin, DriveShortcut, DriveShortcutList } from "@polen/shared";
import { request } from "../../lib/api.ts";
import { driveIsShown } from "../files/places.ts";
import { useDriveStatus } from "./api.ts";

export const shortcutKeys = { all: ["drive", "shortcuts"] as const };

const id = (value: string) => encodeURIComponent(value);

export const shortcutApi = {
  list: () => request<DriveShortcutList>("/api/drive/shortcuts"),
  opened: (itemId: string) => request<DriveShortcut>(`/api/drive/shortcuts/opens/${id(itemId)}`, { method: "POST" }),
  pin: (itemId: string) => request<DrivePin>(`/api/drive/shortcuts/pins/${id(itemId)}`, { method: "PUT" }),
  unpin: (itemId: string) => request<null>(`/api/drive/shortcuts/pins/${id(itemId)}`, { method: "DELETE" }),
};

export const noShortcuts: DriveShortcutList = { pins: [], recent: [], frequent: [] };

export function useDriveShortcuts() {
  const status = useDriveStatus();
  return useQuery({
    queryKey: shortcutKeys.all,
    queryFn: shortcutApi.list,
    enabled: driveIsShown(status.data?.state),
    staleTime: 30_000,
  });
}

export function openedItemId(item: DriveItem | null | undefined): string | null {
  if (!item || item.kind === "folder" || item.trashedAt || item.offlineCopyOf) return null;
  return item.id;
}

export function useRecordOpen(item: DriveItem | null | undefined) {
  const client = useQueryClient();
  const recorded = useRef<string | null>(null);
  const itemId = openedItemId(item);
  useEffect(() => {
    if (!itemId || recorded.current === itemId) return;
    recorded.current = itemId;
    void shortcutApi
      .opened(itemId)
      .then(() => client.invalidateQueries({ queryKey: shortcutKeys.all }))
      .catch(() => undefined);
  }, [itemId, client]);
}

export type PinTarget = { itemId: string; title: string };

export function usePinToggle() {
  const client = useQueryClient();
  const shortcuts = useDriveShortcuts();
  const pinned = new Set((shortcuts.data?.pins ?? []).map((pin) => pin.itemId));
  const toggle = useMutation({
    mutationFn: async ({ target, pin }: { target: PinTarget; pin: boolean }) => {
      if (pin) await shortcutApi.pin(target.itemId);
      else await shortcutApi.unpin(target.itemId);
      return { target, pin };
    },
    onSettled: () => client.invalidateQueries({ queryKey: shortcutKeys.all }),
  });
  return {
    isPinned: (itemId: string) => pinned.has(itemId),
    ready: shortcuts.data !== undefined,
    toggle,
  };
}

export function shortcutHref(shortcut: Pick<DriveShortcut, "itemId">): string {
  return `/drive/i/${shortcut.itemId}`;
}
