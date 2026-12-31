import { createHash } from "node:crypto";
import { maxDriveCommentImageBytes, type DriveCommentImageRef } from "@polen/shared";
import type { DriveClient, DriveResult } from "./client.ts";
import { imageTypeOf } from "./screens-view.ts";

export async function uploadCommentImage(
  client: DriveClient,
  bytes: Uint8Array,
): Promise<DriveResult<DriveCommentImageRef>> {
  if (bytes.byteLength > maxDriveCommentImageBytes) return { ok: false, status: 413, error: "value_too_large" };
  const mediaType = imageTypeOf(bytes);
  if (!mediaType) return { ok: false, status: 400, error: "invalid" };
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const sent = await client.upload(sha256, bytes);
  if (!sent.ok) return sent;
  return { ok: true, data: { sha256, size: bytes.byteLength, mediaType } };
}
