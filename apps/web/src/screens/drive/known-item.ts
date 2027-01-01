import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { ArtifactKind, type DriveItem } from "@polen/shared";
import { driveItemQuery, driveKeys } from "./api.ts";

export type KnownItem = {
  kind: string;
  artifactKind: ArtifactKind | null;
  title: string | null;
  parentId: string | null;
  currentVersion: number | null;
};

const lists = ["items", "results", "recent", "pins", "frequent"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function entriesOf(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  if (!isRecord(data)) return [];
  const listed = lists.flatMap((name) => (Array.isArray(data[name]) ? (data[name] as unknown[]) : []));
  return listed.length > 0 ? listed : [data];
}

function itemOf(entry: unknown): Record<string, unknown> | null {
  if (!isRecord(entry)) return null;
  return isRecord(entry.item) ? entry.item : entry;
}

function findItem(cached: readonly unknown[], itemId: string): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  for (const data of cached) {
    for (const entry of entriesOf(data)) {
      const item = itemOf(entry);
      if (item && (item.id === itemId || item.itemId === itemId) && typeof item.kind === "string") found.push(item);
    }
  }
  return found;
}

export function knownItemIn(cached: readonly unknown[], itemId: string): KnownItem | null {
  const found = findItem(cached, itemId);
  const text = (name: string) =>
    found.map((item) => item[name]).find((value) => typeof value === "string") as string | undefined;
  const kind = text("kind");
  if (!kind) return null;
  const artifactKind = ArtifactKind.safeParse(text("artifactKind"));
  const versions = found.map((item) => item.currentVersion).filter((value) => typeof value === "number");
  return {
    kind,
    artifactKind: artifactKind.success ? artifactKind.data : null,
    title: text("title") ?? null,
    parentId: text("parentId") ?? null,
    currentVersion: versions.length > 0 ? Math.max(...versions) : null,
  };
}

export function listedItemIn(cached: readonly unknown[], itemId: string): DriveItem | undefined {
  return findItem(cached, itemId).find(
    (item) => item.id === itemId && isRecord(item.access) && typeof item.currentVersion === "number",
  ) as DriveItem | undefined;
}

export function cachedDriveData(client: QueryClient): unknown[] {
  return client.getQueriesData({ queryKey: driveKeys.all }).map(([, data]) => data);
}

export function knownItem(client: QueryClient, itemId: string): KnownItem | null {
  return knownItemIn(cachedDriveData(client), itemId);
}

export function useDriveFolder(folderId: string | undefined) {
  const client = useQueryClient();
  return useQuery({
    ...driveItemQuery(folderId ?? ""),
    enabled: Boolean(folderId),
    placeholderData: () => listedItemIn(cachedDriveData(client), folderId ?? ""),
  });
}

export function useKnownItem(itemId: string | undefined): KnownItem | null {
  const client = useQueryClient();
  const item = useQuery({ ...driveItemQuery(itemId ?? ""), enabled: Boolean(itemId) });
  if (!itemId || item.error) return null;
  return knownItem(client, itemId);
}
