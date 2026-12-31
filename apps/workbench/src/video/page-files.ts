import { mkdir, open, realpath, rm, stat } from "node:fs/promises";
import { dirname, extname, join, relative, sep } from "node:path";

export const pageOrigin = "http://video.invalid";
export const maxPartBytes = 4 * 1024 * 1024;

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
};

export function typeOfFile(path: string): string {
  return types[extname(path).toLowerCase()] ?? "application/octet-stream";
}

export function isInsideFolder(folder: string, path: string): boolean {
  return path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep);
}

export async function fileInFolder(folder: string, path: string): Promise<string | null> {
  try {
    const root = await realpath(folder);
    const found = await realpath(join(root, path));
    return isInsideFolder(root, found) && (await stat(found)).isFile() ? found : null;
  } catch {
    return null;
  }
}

async function nearestFolder(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (dirname(path) === path) throw error;
    return nearestFolder(dirname(path));
  }
}

export async function clearPlaceFor(folder: string, output: string): Promise<boolean> {
  const place = dirname(output);
  if (!isInsideFolder(await realpath(folder), await nearestFolder(place))) return false;
  await mkdir(place, { recursive: true });
  await rm(output, { force: true });
  return true;
}

export function pathOfAddress(address: string): string | null {
  try {
    const parsed = new URL(address);
    if (parsed.origin !== pageOrigin) return null;
    const path = decodeURIComponent(parsed.pathname);
    return path.includes("\0") ? null : path;
  } catch {
    return null;
  }
}

export async function addressOfPage(folder: string, page: string): Promise<string | null> {
  const found = await fileInFolder(folder, page);
  if (!found) return null;
  const path = relative(await realpath(folder), found);
  return `${pageOrigin}/${path.split(sep).map(encodeURIComponent).join("/")}`;
}

export type ByteRange = { start: number; end: number };

export function byteRange(header: string | undefined, size: number): ByteRange | null {
  const found = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!found || size === 0 || (!found[1] && !found[2])) return null;
  const start = found[1] ? Number(found[1]) : Math.max(0, size - Number(found[2]));
  const end = found[1] && found[2] ? Math.min(Number(found[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end: Math.min(end, start + maxPartBytes - 1) } : null;
}

export type ServedFile = { size: number; range: ByteRange | null; body: Buffer };

export async function readServed(path: string, header: string | undefined): Promise<ServedFile> {
  const handle = await open(path, "r");
  try {
    const { size } = await handle.stat();
    const range = byteRange(header, size);
    if (!range) return { size, range, body: await handle.readFile() };
    const body = Buffer.alloc(range.end - range.start + 1);
    const { bytesRead } = await handle.read(body, 0, body.length, range.start);
    return { size, range, body: body.subarray(0, bytesRead) };
  } finally {
    await handle.close();
  }
}
