import { createHash } from "node:crypto";
import { z } from "zod";
import { DriveBlobDigest } from "@polen/shared";
import type { Sql } from "@polen/service";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { lockBlob } from "./blobs.ts";

export const maxBoardImageBytes = 8_000_000;
export const maxBoardImagesPerCallBytes = 24_000_000;
const fittedSide = 480;

export const boardImageTypes = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
} as const;
export type BoardImageExtension = keyof typeof boardImageTypes;

export const BoardImageRef = z.object({
  sha256: DriveBlobDigest,
  size: z.number().int().positive().max(maxBoardImageBytes),
  mediaType: z.string().max(200).optional(),
  name: z.string().max(255).optional(),
});
export type BoardImageRef = z.infer<typeof BoardImageRef>;

export class BoardImageError extends Error {}

const tooBig = `an image takes at most ${maxBoardImageBytes / 1_000_000} MB`;
const notImage = "an image must be a PNG, JPEG, WebP or GIF";
const base64Text = /^[A-Za-z0-9+/=_-]+$/;

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

export function boardImageExtensionOf(bytes: Uint8Array): BoardImageExtension | null {
  if (bytes.byteLength < 12) return null;
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpg";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "webp";
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return "gif";
  return null;
}

export type CheckedBoardImage = {
  bytes: Uint8Array;
  sha256: string;
  extension: BoardImageExtension;
  mediaType: string;
  file: string;
};

export function checkedBoardImage(bytes: Uint8Array): CheckedBoardImage {
  if (bytes.byteLength === 0) throw new BoardImageError(notImage);
  if (bytes.byteLength > maxBoardImageBytes) throw new BoardImageError(tooBig);
  const extension = boardImageExtensionOf(bytes);
  if (!extension) throw new BoardImageError(notImage);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return {
    bytes,
    sha256,
    extension,
    mediaType: boardImageTypes[extension],
    file: `${sha256.slice(0, 32)}.${extension}`,
  };
}

export function boardImageFromText(text: string): Uint8Array {
  const trimmed = text.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    throw new BoardImageError(
      "the Drive does not fetch pictures from the web: download it, then pass it as base64 or upload it first and pass its sha256 and size",
    );
  }
  const body = trimmed.startsWith("data:") ? trimmed.slice(trimmed.indexOf(",") + 1) : trimmed;
  const compact = body.replace(/\s+/g, "");
  if (!compact || !base64Text.test(compact)) throw new BoardImageError(notImage);
  return new Uint8Array(Buffer.from(compact, "base64"));
}

export function boardImageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const extension = boardImageExtensionOf(bytes);
  try {
    if (extension === "png") return { width: view.readUInt32BE(16), height: view.readUInt32BE(20) };
    if (extension === "gif") return { width: view.readUInt16LE(6), height: view.readUInt16LE(8) };
    if (extension === "webp") {
      const chunk = view.toString("latin1", 12, 16);
      if (chunk === "VP8 ") return { width: view.readUInt16LE(26) & 0x3fff, height: view.readUInt16LE(28) & 0x3fff };
      if (chunk === "VP8L") {
        const b0 = view[21] ?? 0;
        const b1 = view[22] ?? 0;
        const b2 = view[23] ?? 0;
        const b3 = view[24] ?? 0;
        return {
          width: 1 + (((b1 & 0x3f) << 8) | b0),
          height: 1 + (((b3 & 0xf) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)),
        };
      }
      if (chunk === "VP8X") return { width: 1 + view.readUIntLE(24, 3), height: 1 + view.readUIntLE(27, 3) };
      return null;
    }
    if (extension === "jpg") {
      let at = 2;
      while (at + 9 < view.length) {
        if (view[at] !== 0xff) return null;
        const marker = view[at + 1] ?? 0;
        if (marker === 0xff) {
          at += 1;
          continue;
        }
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          at += 2;
          continue;
        }
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { width: view.readUInt16BE(at + 7), height: view.readUInt16BE(at + 5) };
        }
        at += 2 + view.readUInt16BE(at + 2);
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function fittedBoardImageSize(
  bytes: Uint8Array,
  wanted: { w?: unknown; h?: unknown },
): { w: number; h: number } {
  const natural = boardImageSize(bytes);
  const ratio = natural?.width && natural.height ? natural.width / natural.height : 4 / 3;
  const width = Number(wanted.w);
  const height = Number(wanted.h);
  const hasWidth = wanted.w !== undefined && wanted.w !== null && Number.isFinite(width);
  const hasHeight = wanted.h !== undefined && wanted.h !== null && Number.isFinite(height);
  if (hasWidth && hasHeight) return { w: width, h: height };
  if (hasWidth) return { w: width, h: Math.round(width / ratio) };
  if (hasHeight) return { w: Math.round(height * ratio), h: height };
  const side = Math.max(natural?.width ?? fittedSide, natural?.height ?? fittedSide);
  const scale = Math.min(1, fittedSide / side);
  const fitted = natural
    ? { w: natural.width * scale, h: natural.height * scale }
    : { w: fittedSide, h: fittedSide / ratio };
  return { w: Math.max(24, Math.round(fitted.w)), h: Math.max(24, Math.round(fitted.h)) };
}

async function readStored(store: BlobStore, sha256: string): Promise<Uint8Array | null> {
  const blob = await store.get(sha256);
  return blob ? new Uint8Array(await new Response(blob.body).arrayBuffer()) : null;
}

async function bytesOfRef(tx: Sql, store: BlobStore, caller: DriveCaller, fileId: string, ref: BoardImageRef) {
  const known = await tx.query<{ size: unknown }>(
    `SELECT b.size FROM blobs b
     WHERE b.sha256 = $1 AND (
       EXISTS (SELECT 1 FROM blob_uploads u WHERE u.sha256 = b.sha256 AND u.person_id = $2)
       OR EXISTS (SELECT 1 FROM screen_board_images i WHERE i.sha256 = b.sha256 AND i.file_id = $3))`,
    [ref.sha256, caller.personId, fileId],
  );
  const row = known.rows[0];
  if (!row || Number(row.size) !== ref.size) {
    throw new BoardImageError(
      "that upload is not there: upload the picture again and pass the sha256 and size it gave",
    );
  }
  const bytes = await readStored(store, ref.sha256);
  if (!bytes) throw new BoardImageError("that upload is not there: upload the picture again");
  return bytes;
}

async function keepImage(
  tx: Sql,
  store: BlobStore,
  caller: DriveCaller,
  fileId: string,
  page: string,
  image: CheckedBoardImage,
): Promise<void> {
  await lockBlob(tx, image.sha256);
  const known = await tx.query("SELECT 1 FROM blobs WHERE sha256 = $1", [image.sha256]);
  if (known.rows.length === 0) {
    await store.put(image.sha256, image.bytes);
    await tx.query("INSERT INTO blobs (sha256, size) VALUES ($1, $2)", [image.sha256, image.bytes.byteLength]);
  }
  await tx.query(
    `INSERT INTO screen_board_images (file_id, file, page_key, sha256, media_type, size, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (file_id, file) DO NOTHING`,
    [fileId, image.file, page, image.sha256, image.mediaType, image.bytes.byteLength, caller.personId],
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function prepareBoardImages(
  tx: Sql,
  store: BlobStore,
  caller: DriveCaller,
  fileId: string,
  page: string,
  ops: unknown,
): Promise<unknown> {
  if (!Array.isArray(ops)) return ops;
  let total = 0;
  const stored = async (value: unknown, wanted: { w?: unknown; h?: unknown } | null) => {
    const ref = BoardImageRef.safeParse(value);
    const raw =
      typeof value === "string"
        ? boardImageFromText(value)
        : ref.success
          ? await bytesOfRef(tx, store, caller, fileId, ref.data)
          : null;
    if (!raw) throw new BoardImageError(`${notImage}: pass base64, or the sha256 and size of an upload`);
    const image = checkedBoardImage(raw);
    total += image.bytes.byteLength;
    if (total > maxBoardImagesPerCallBytes) {
      throw new BoardImageError(
        `one call takes at most ${maxBoardImagesPerCallBytes / 1_000_000} MB of images; send the rest in another call`,
      );
    }
    await keepImage(tx, store, caller, fileId, page, image);
    return { src: image.file, ...(wanted ? fittedBoardImageSize(image.bytes, wanted) : {}) };
  };
  const out: unknown[] = [];
  for (const op of ops) {
    if (
      isRecord(op) &&
      op.op === "add" &&
      isRecord(op.item) &&
      op.item.type === "image" &&
      op.item.image !== undefined
    ) {
      const { image, ...item } = op.item;
      out.push({ ...op, item: { ...item, ...(await stored(image, { w: item.w, h: item.h })) } });
    } else if (isRecord(op) && op.op === "update" && isRecord(op.set) && op.set.image !== undefined) {
      const { image, ...set } = op.set;
      out.push({ ...op, set: { ...set, ...(await stored(image, null)) } });
    } else out.push(op);
  }
  return out;
}

export async function storedBoardImage(
  sql: Sql,
  store: BlobStore,
  fileId: string,
  file: string,
): Promise<{ bytes: Uint8Array; mediaType: string } | null> {
  const found = await sql.query<{ sha256: string; media_type: string }>(
    "SELECT sha256, media_type FROM screen_board_images WHERE file_id = $1 AND file = $2",
    [fileId, file],
  );
  const row = found.rows[0];
  if (!row) return null;
  const bytes = await readStored(store, row.sha256);
  if (!bytes) return null;
  const extension = boardImageExtensionOf(bytes);
  if (!extension || !file.endsWith(`.${extension}`)) return null;
  return { bytes, mediaType: boardImageTypes[extension] };
}

export async function importBoardImage(
  tx: Sql,
  store: BlobStore,
  caller: DriveCaller,
  fileId: string,
  page: string,
  bytes: Uint8Array,
): Promise<string> {
  const image = checkedBoardImage(bytes);
  await keepImage(tx, store, caller, fileId, page, image);
  return image.file;
}
