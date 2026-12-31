import { DriveItem, DriveVersion } from "@polen/shared";
import type { DriveClient, DriveResult } from "./client.ts";
import type { OfflineCopies } from "./offline.ts";

async function settle<T>(
  offline: OfflineCopies | null,
  itemId: string,
  result: DriveResult<T>,
  keep: (data: T) => Promise<void>,
  copy: () => Promise<T | null>,
): Promise<DriveResult<T>> {
  if (!offline) return result;
  if (result.ok) {
    await keep(result.data);
    return result;
  }
  if (result.error === "unreachable") {
    const kept = await copy();
    return kept === null ? result : { ok: true, data: kept };
  }
  if (result.error === "not_found" || result.error === "forbidden") await offline.forget(itemId);
  if (result.error === "device_revoked") await offline.wipe();
  return result;
}

export async function readItem(
  client: DriveClient,
  offline: OfflineCopies | null,
  itemId: string,
): Promise<DriveResult<DriveItem>> {
  return settle(
    offline,
    itemId,
    await client.request("GET", `/items/${itemId}`, DriveItem),
    async (item) => offline?.rememberItem(item),
    async () => {
      const kept = await offline?.item(itemId);
      return kept ? { ...kept.item, offlineCopyOf: kept.openedAt } : null;
    },
  );
}

export async function readVersion(
  client: DriveClient,
  offline: OfflineCopies | null,
  itemId: string,
  number: number,
): Promise<DriveResult<DriveVersion>> {
  return settle(
    offline,
    itemId,
    await client.request("GET", `/items/${itemId}/versions/${number}`, DriveVersion),
    async (version) => offline?.rememberVersion(version),
    async () => (await offline?.version(itemId, number)) ?? null,
  );
}

export async function readBlob(
  client: DriveClient,
  offline: OfflineCopies | null,
  itemId: string,
  sha256: string,
): Promise<DriveResult<Uint8Array>> {
  return settle(
    offline,
    itemId,
    await client.download(itemId, sha256),
    async (bytes) => offline?.rememberBlob(itemId, sha256, bytes),
    async () => (await offline?.blob(itemId, sha256)) ?? null,
  );
}
