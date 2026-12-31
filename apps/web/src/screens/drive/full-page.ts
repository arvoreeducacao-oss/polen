import { useQueryClient } from "@tanstack/react-query";
import { matchPath, useLocation } from "react-router";
import { driveKeys, useDriveItem } from "./api.ts";

const itemPath = "/drive/i/:itemId";

function itemsOf(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  if (typeof data === "object" && data !== null && "items" in data && Array.isArray(data.items)) return data.items;
  return [];
}

export function kindInCachedData(entries: readonly unknown[], itemId: string): string | null {
  for (const entry of entries) {
    for (const item of itemsOf(entry)) {
      if (typeof item !== "object" || item === null) continue;
      if ("id" in item && item.id === itemId && "kind" in item && typeof item.kind === "string") return item.kind;
    }
  }
  return null;
}

export function useKnownItemKind(itemId: string | undefined): string | null {
  const client = useQueryClient();
  const item = useDriveItem(itemId);
  if (!itemId) return null;
  if (item.data) return item.data.kind;
  if (item.error) return null;
  const cached = client.getQueriesData({ queryKey: driveKeys.all }).map(([, data]) => data);
  return kindInCachedData(cached, itemId);
}

export function useScreensFullPage(): boolean {
  const { pathname } = useLocation();
  const itemId = matchPath(itemPath, pathname)?.params.itemId;
  return useKnownItemKind(itemId) === "screens";
}
