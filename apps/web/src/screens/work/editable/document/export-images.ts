import { documentImageIds, isEditableImageMime, type DocumentContent } from "@polen/shared";
import { editableImageUrl, type EditableImageSource } from "../images.tsx";

export type ExportImage = {
  dataUrl: string;
  bytes: Uint8Array;
  type: "png" | "jpg" | "gif";
  width: number;
  height: number;
};

export type ExportImages = ReadonlyMap<string, ExportImage>;

function readDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("The image could not be read."));
    reader.readAsDataURL(blob);
  });
}

async function asRaster(blob: Blob, bitmap: ImageBitmap): Promise<{ bytes: Uint8Array; type: ExportImage["type"] }> {
  if (blob.type === "image/png") return { bytes: new Uint8Array(await blob.arrayBuffer()), type: "png" };
  if (blob.type === "image/jpeg") return { bytes: new Uint8Array(await blob.arrayBuffer()), type: "jpg" };
  if (blob.type === "image/gif") return { bytes: new Uint8Array(await blob.arrayBuffer()), type: "gif" };
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  const png = await canvas.convertToBlob({ type: "image/png" });
  return { bytes: new Uint8Array(await png.arrayBuffer()), type: "png" };
}

async function loadImage(url: string): Promise<ExportImage | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!isEditableImageMime(blob.type)) return null;
    const bitmap = await createImageBitmap(blob);
    try {
      const raster = await asRaster(blob, bitmap);
      return { dataUrl: await readDataUrl(blob), ...raster, width: bitmap.width, height: bitmap.height };
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

export async function loadExportImages(
  content: DocumentContent,
  urlOf: EditableImageSource = editableImageUrl,
): Promise<ExportImages> {
  const ids = [...new Set(documentImageIds(content))];
  const loaded = await Promise.all(ids.map(async (id) => [id, await loadImage(urlOf(id))] as const));
  return new Map(loaded.flatMap(([id, image]) => (image ? [[id, image] as const] : [])));
}
