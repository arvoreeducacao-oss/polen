import { isDriveFilm, type DriveBlobRef } from "@polen/shared";

export const inlineImageTypes: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
]);

export type AttachmentMediaKind = "image" | "video" | "file";

export function baseMime(mediaType: string): string {
  return (mediaType.split(";")[0] ?? "").trim().toLowerCase();
}

export function attachmentMediaKind(file: Pick<DriveBlobRef, "mediaType">): AttachmentMediaKind {
  if (inlineImageTypes.has(baseMime(file.mediaType))) return "image";
  if (isDriveFilm(file)) return "video";
  return "file";
}
