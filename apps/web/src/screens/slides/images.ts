import { editableClipMime, isEditableImageMime } from "@polen/shared";
import { editableImageUrl, type EditableImageSource } from "../work/editable/images.tsx";

export type LoadDeckImage = (fileId: string) => Promise<string | null>;

const filePathPattern = /\/api\/files\/([^/?#]+)$/;

export function fileIdFromSource(source: string): string | null {
  const match = source.match(filePathPattern);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("read_failed"));
    reader.readAsDataURL(blob);
  });
}

const signatureBytes = 12;

function signedPictureType(head: Uint8Array): string | null {
  const starts = (bytes: readonly number[], at = 0) => bytes.every((byte, index) => head[at + index] === byte);
  if (starts([0x89, 0x50, 0x4e, 0x47])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  if (starts([0x66, 0x74, 0x79, 0x70], 4)) return editableClipMime;
  return null;
}

export async function fetchImage(url: string): Promise<Blob | null> {
  try {
    const response = await fetch(url, { credentials: "same-origin" });
    if (!response.ok) return null;
    const blob = await response.blob();
    if (blob.type.startsWith("image/") || blob.type === editableClipMime) return blob;
    const type = signedPictureType(new Uint8Array(await blob.slice(0, signatureBytes).arrayBuffer()));
    return type ? blob.slice(0, blob.size, type) : null;
  } catch {
    return null;
  }
}

export function imageLoaderFor(source: EditableImageSource): LoadDeckImage {
  return async (fileId) => {
    try {
      const blob = await fetchImage(source(fileId));
      if (!blob || !isEditableImageMime(blob.type)) return null;
      return await blobToDataUrl(blob);
    } catch {
      return null;
    }
  };
}

export const loadPolenImage: LoadDeckImage = imageLoaderFor(editableImageUrl);
