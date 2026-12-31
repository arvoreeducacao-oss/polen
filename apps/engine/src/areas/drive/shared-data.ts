import {
  SharedDataKeyInfo,
  SharedDataList,
  SharedDataRead,
  SharedDataRemoved,
  maxSharedDataValueBytes,
  sharedDataValueBytes,
  type SharedDataValue,
} from "@polen/shared";
import type { DriveClient, DriveResult } from "./client.ts";
import type { DriveLinks } from "./links.ts";

function dataPath(itemId: string, key: string): string {
  return `/items/${encodeURIComponent(itemId)}/shared-data/${encodeURIComponent(key)}`;
}

export class ArtifactSharedData {
  private readonly client: DriveClient;
  private readonly links: DriveLinks;

  constructor(options: { client: DriveClient; links: DriveLinks }) {
    this.client = options.client;
    this.links = options.links;
  }

  async itemOf(artifactId: string): Promise<string | null> {
    return (await this.links.get("artifact", artifactId))?.itemId ?? null;
  }

  list(itemId: string, prefix: string): Promise<DriveResult<SharedDataList>> {
    const query = prefix ? `?${new URLSearchParams({ prefix }).toString()}` : "";
    return this.client.request("GET", `/items/${encodeURIComponent(itemId)}/shared-data${query}`, SharedDataList);
  }

  read(itemId: string, key: string): Promise<DriveResult<SharedDataRead>> {
    return this.client.request("GET", dataPath(itemId, key), SharedDataRead);
  }

  async write(itemId: string, key: string, value: SharedDataValue): Promise<DriveResult<SharedDataKeyInfo>> {
    if (sharedDataValueBytes(value) > maxSharedDataValueBytes) {
      return { ok: false, status: 413, error: "value_too_large" };
    }
    return this.client.request("PUT", dataPath(itemId, key), SharedDataKeyInfo, { value });
  }

  remove(itemId: string, key: string): Promise<DriveResult<SharedDataRemoved>> {
    return this.client.request("DELETE", dataPath(itemId, key), SharedDataRemoved);
  }
}
