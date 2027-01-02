import { ArtifactDataEntry, SharedDataList, SharedDataRead } from "@polen/shared";
import { request } from "../../lib/api.ts";
import type { SharedStorage, StorageHost } from "../apps/bridge.ts";

const json = (body: unknown) => JSON.stringify(body);
const untilComputerStarts = { waitsForComputer: true };

function sharedStorageAt(base: string): SharedStorage {
  const at = (key: string) => `${base}/${encodeURIComponent(key)}`;
  return {
    read: async (key) => SharedDataRead.parse(await request(at(key))).entry?.value ?? null,
    write: async (key, value) => {
      await request(at(key), { method: "PUT", body: json({ value }) }, untilComputerStarts);
    },
    remove: async (key) => {
      await request(at(key), { method: "DELETE" }, untilComputerStarts);
    },
    list: async (prefix) => {
      const path = prefix ? `${base}?${new URLSearchParams({ prefix }).toString()}` : base;
      return SharedDataList.parse(await request(path)).keys.map((entry) => entry.key);
    },
  };
}

export function artifactSharedStorage(artifactId: string): SharedStorage {
  return sharedStorageAt(`/api/drive/artifacts/${encodeURIComponent(artifactId)}/shared-data`);
}

export function driveItemStorageHost(itemId: string): StorageHost {
  const item = encodeURIComponent(itemId);
  const at = (key: string) => `/api/drive/items/${item}/data/${encodeURIComponent(key)}`;
  return {
    readData: async (key) => ArtifactDataEntry.parse(await request(at(key))).value,
    writeData: async (key, value) => {
      await request(at(key), { method: "PUT", body: json({ value }) }, untilComputerStarts);
    },
    removeData: async (key) => {
      await request(at(key), { method: "DELETE" }, untilComputerStarts);
    },
    shared: sharedStorageAt(`/api/drive/items/${item}/shared-data`),
  };
}
