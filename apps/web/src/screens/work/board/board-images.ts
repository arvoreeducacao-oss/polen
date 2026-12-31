import type { BinaryFileData, BinaryFiles, DataURL } from "@excalidraw/excalidraw/types";
import type { FileId } from "@excalidraw/excalidraw/element/types";
import { isEditableImageMime, maxEditableImageBytes } from "@polen/shared";
import type { StoredBoardFile } from "@polen/shared/board";

export type BoardSceneFile = BinaryFileData | StoredBoardFile;
export type BoardSceneFiles = Record<string, BoardSceneFile>;

const storedFileIdPattern = /^file_[0-9a-z]{16}$/;
const extensions: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

export function isStoredBoardImage(file: unknown): file is StoredBoardFile {
  if (typeof file !== "object" || file === null) return false;
  const candidate = file as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.fileId === "string" &&
    storedFileIdPattern.test(candidate.fileId) &&
    typeof candidate.mimeType === "string" &&
    isEditableImageMime(candidate.mimeType) &&
    !("dataURL" in candidate)
  );
}

export function embeddedImages(files: BoardSceneFiles): BinaryFileData[] {
  return Object.values(files).filter((file): file is BinaryFileData => !isStoredBoardImage(file));
}

export function storedImages(files: BoardSceneFiles): StoredBoardFile[] {
  return Object.values(files).filter(isStoredBoardImage);
}

export function storedFileIdsIn(files: unknown): string[] {
  if (typeof files !== "object" || files === null) return [];
  return [...new Set(Object.values(files).flatMap((file) => (isStoredBoardImage(file) ? [file.fileId] : [])))];
}

export function imagesToStore(
  usedFileIds: ReadonlySet<string>,
  files: BinaryFiles,
  stored: ReadonlyMap<string, StoredBoardFile>,
): BinaryFileData[] {
  return [...usedFileIds].flatMap((id) => {
    const file = files[id];
    if (!file || stored.has(id) || !isEditableImageMime(file.mimeType)) return [];
    return file.dataURL.startsWith(`data:${file.mimeType};base64,`) ? [file] : [];
  });
}

function decodedBytes(dataURL: string): number {
  const base64 = dataURL.slice(dataURL.indexOf(",") + 1);
  return Math.floor((base64.length * 3) / 4);
}

export function fitsStoredImage(file: BinaryFileData): boolean {
  return decodedBytes(file.dataURL) <= maxEditableImageBytes;
}

export function imageFileOf(file: BinaryFileData): File {
  const binary = atob(file.dataURL.slice(file.dataURL.indexOf(",") + 1));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new File([bytes], `board-image.${extensions[file.mimeType] ?? "png"}`, { type: file.mimeType });
}

async function dataUrlOf(blob: Blob, mimeType: string): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

export async function storedImageData(file: StoredBoardFile, url: string): Promise<BinaryFileData | null> {
  const response = await fetch(url);
  if (!response.ok) return null;
  return {
    id: file.id as FileId,
    mimeType: file.mimeType,
    dataURL: (await dataUrlOf(await response.blob(), file.mimeType)) as DataURL,
    created: file.created,
  };
}

export async function resolvedImages(files: BoardSceneFiles, urlOf: (fileId: string) => string): Promise<BinaryFiles> {
  const resolved: BinaryFiles = {};
  for (const file of embeddedImages(files)) resolved[file.id] = file;
  const loaded = await Promise.all(
    storedImages(files).map((file) => storedImageData(file, urlOf(file.fileId)).catch(() => null)),
  );
  for (const file of loaded) if (file) resolved[file.id] = file;
  return resolved;
}
