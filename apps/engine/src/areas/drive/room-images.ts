import { createHash } from "node:crypto";
import {
  DriveRoomFiles,
  isEditableFileMime,
  maxEditableImageBytes,
  type DriveArtifactFile,
  type DriveRoomImagesBody,
} from "@polen/shared";
import type { FileService } from "../../files/service.ts";
import type { DriveClient, DriveResult } from "./client.ts";

export async function shareRoomImages(
  client: DriveClient,
  files: FileService,
  itemId: string,
  input: DriveRoomImagesBody,
): Promise<DriveResult<DriveRoomFiles>> {
  const shared: DriveArtifactFile[] = [];
  for (const fileId of new Set(input.fileIds)) {
    const stored = await files.read(fileId);
    if (!stored || !isEditableFileMime(stored.file.mime)) continue;
    const bytes = new Uint8Array(stored.bytes);
    if (bytes.byteLength === 0 || bytes.byteLength > maxEditableImageBytes) continue;
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const uploaded = await client.upload(sha256, bytes);
    if (!uploaded.ok) return uploaded;
    shared.push({
      id: fileId,
      blob: {
        sha256,
        size: bytes.byteLength,
        mediaType: stored.file.mime,
        name: stored.file.name.trim().slice(0, 255) || "image",
      },
    });
  }
  if (shared.length === 0) return client.request("GET", `/items/${itemId}/room-files`, DriveRoomFiles);
  return client.request("POST", `/items/${itemId}/room-files`, DriveRoomFiles, { files: shared });
}
