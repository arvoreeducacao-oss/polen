import { inflateRawSync } from "node:zlib";

export const maxInflatedWorkbookBytes = 100 * 1024 * 1024;
export const maxInflatedDocumentBytes = 50 * 1024 * 1024;
const maxZipEntries = 10_000;
const localHeaderSignature = 0x04034b50;
const centralHeaderSignature = 0x02014b50;
const zip64LocatorSignature = 0x07064b50;
const endOfDirectoryMarker = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const endOfDirectoryBytes = 22;
const zip64LocatorBytes = 20;
const zip64Marker = 0xffffffff;

function lastEndOfDirectory(bytes: Uint8Array): number {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).lastIndexOf(endOfDirectoryMarker);
}

function startsWithLocalHeader(view: DataView): boolean {
  return view.byteLength >= 4 && view.getUint32(0, true) === localHeaderSignature;
}

export function zipInflatesWithin(bytes: Uint8Array, limit = maxInflatedWorkbookBytes): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = lastEndOfDirectory(bytes);
  if (end < 0) return !startsWithLocalHeader(view);
  if (end + endOfDirectoryBytes > bytes.byteLength) return false;
  if (end >= zip64LocatorBytes && view.getUint32(end - zip64LocatorBytes, true) === zip64LocatorSignature) return false;
  const entries = view.getUint16(end + 10, true);
  const directorySize = view.getUint32(end + 12, true);
  const directoryOffset = view.getUint32(end + 16, true);
  if (entries > maxZipEntries || view.getUint16(end + 8, true) !== entries) return false;
  if (directoryOffset + directorySize !== end) return false;
  if (entries > 0 && !startsWithLocalHeader(view)) return false;
  let offset = directoryOffset;
  let remaining = limit;
  for (let index = 0; index < entries; index += 1) {
    if (offset + 46 > end || view.getUint32(offset, true) !== centralHeaderSignature) return false;
    const method = view.getUint16(offset + 10, true);
    const compressed = view.getUint32(offset + 20, true);
    const declared = view.getUint32(offset + 24, true);
    const local = view.getUint32(offset + 42, true);
    if (compressed === zip64Marker || declared === zip64Marker || local === zip64Marker) return false;
    if (declared > remaining) return false;
    if (local + 30 > bytes.byteLength || view.getUint32(local, true) !== localHeaderSignature) return false;
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (start + compressed > bytes.byteLength) return false;
    const data = bytes.subarray(start, start + compressed);
    let size: number;
    if (method === 0) size = data.byteLength;
    else if (method === 8) {
      try {
        size = inflateRawSync(data, { maxOutputLength: Math.max(1, remaining) }).byteLength;
      } catch {
        return false;
      }
    } else return false;
    remaining -= size;
    offset +=
      46 + view.getUint16(offset + 28, true) + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  return offset === end;
}
