export type DriveBlobPlace = { itemId: string; sha256: string };

export function driveBlobUrl(itemId: string, sha256: string): string {
  return `/api/drive/items/${encodeURIComponent(itemId)}/blobs/${sha256}`;
}

export function driveBlobOf(url: string): DriveBlobPlace | null {
  const [, itemId, sha256] = /^\/api\/drive\/items\/([^/]+)\/blobs\/([0-9a-f]{64})$/.exec(url) ?? [];
  return itemId && sha256 ? { itemId: decodeURIComponent(itemId), sha256 } : null;
}
