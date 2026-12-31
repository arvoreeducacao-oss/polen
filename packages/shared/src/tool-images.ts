import { z } from "zod";
import { maxImageAttachmentBytes } from "./attachments.ts";

export const ToolImage = z.object({ mime: z.string().min(1).max(100), base64: z.string().min(1) });
export type ToolImage = z.infer<typeof ToolImage>;

export type ToolImageRefusal = "too_large" | "not_an_image";

export const maxToolResultImages = 5;

const base64Shape = /^[A-Za-z0-9+/]+={0,2}$/;
const sniffedChars = 16;

function startsWith(head: Uint8Array, bytes: readonly number[], at = 0): boolean {
  return bytes.every((byte, index) => head[at + index] === byte);
}

export function imageTypeOfBytes(head: Uint8Array): string | null {
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(head, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(head, [0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (startsWith(head, [0x52, 0x49, 0x46, 0x46]) && startsWith(head, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

export function toolImage(base64: string): ToolImage | ToolImageRefusal {
  const compact = base64.replace(/\s+/g, "");
  if (compact.length < sniffedChars || compact.length % 4 !== 0 || !base64Shape.test(compact)) return "not_an_image";
  const padding = compact.endsWith("==") ? 2 : compact.endsWith("=") ? 1 : 0;
  if ((compact.length / 4) * 3 - padding > maxImageAttachmentBytes) return "too_large";
  const head = Uint8Array.from(atob(compact.slice(0, sniffedChars)), (character) => character.charCodeAt(0));
  const mime = imageTypeOfBytes(head);
  return mime ? { mime, base64: compact } : "not_an_image";
}

export const attachedImageNote = "[Image attached to this result.]";

export function toolImageNote(refusal: ToolImageRefusal): string {
  return refusal === "too_large"
    ? `[An image over ${maxImageAttachmentBytes / (1024 * 1024)} MB, too large for the model to see.]`
    : "[An image in a format the model cannot see.]";
}

export function extraImagesNote(count: number): string {
  return `[${count} more ${count === 1 ? "image was" : "images were"} left out: a tool result shows up to ${maxToolResultImages}.]`;
}
