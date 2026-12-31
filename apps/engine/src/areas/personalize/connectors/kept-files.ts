import {
  analysisToolName,
  importSpreadsheetToolName,
  startCodeWorkToolName,
  toolImage,
  type AttachmentPart,
  type ToolImage,
} from "@polen/shared";
import { maxUploadBytes } from "../../../files/service.ts";
import { isWorkbookFile } from "../../../files/spreadsheet-text.ts";
import { findResultFiles, type FoundFile } from "./result-files.ts";

export type ConnectorFileStore = {
  save: (input: {
    name: string;
    mime: string;
    bytes: Uint8Array;
    conversationId: string;
  }) => Promise<{ id: string; name: string; mime: string; size: number }>;
};

export type ConnectorFileSaved = (conversationId: string, part: AttachmentPart) => Promise<unknown>;

export type KeptFiles = { result: Record<string, unknown>; parts: AttachmentPart[]; images: ToolImage[] };

const delimitedExtensions = /\.(csv|tsv)$/i;
const delimitedMimes = new Set(["text/csv", "text/tab-separated-values"]);

export function readableSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function waysToOpen(file: { name: string; mime: string }): string {
  const workbook = isWorkbookFile(file);
  const delimited = delimitedExtensions.test(file.name) || delimitedMimes.has(file.mime);
  const ways = [
    ...(workbook || delimited
      ? [`${importSpreadsheetToolName} with file "${file.name}" opens it as a spreadsheet`]
      : []),
    ...(workbook ? [] : [`${analysisToolName} reads it at /data/${file.name}`]),
    `in a code folder (${startCodeWorkToolName}) it is at input/${file.name}`,
  ];
  return `${ways.join("; ")}.`;
}

export function savedFileNote(file: { name: string; mime: string; size: number }, shown = false): string {
  const bytes = shown ? "The image itself is attached to this result." : "Its bytes are not shown here.";
  return `[File saved as an attachment of this conversation: "${file.name}" (${readableSize(file.size)}, ${file.mime}). ${bytes} To use it: ${waysToOpen(file)}]`;
}

function shownImage(file: { mime: string; bytes: Buffer }): ToolImage | null {
  if (!file.mime.startsWith("image/")) return null;
  const image = toolImage(file.bytes.toString("base64"));
  return typeof image === "string" ? null : image;
}

export function tooLargeFileNote(file: Pick<FoundFile, "name" | "mime" | "size">, limitBytes: number): string {
  return `[The connector returned the file "${file.name}" (${readableSize(file.size)}, ${file.mime}), over the ${readableSize(limitBytes)} limit for attachments, so it was not brought into this conversation. Tell the person.]`;
}

export function unsavedFileNote(file: Pick<FoundFile, "name" | "mime" | "size">): string {
  return `[The connector returned the file "${file.name}" (${readableSize(file.size)}, ${file.mime}), but it could not be saved in this conversation. Tell the person.]`;
}

export async function keepResultFiles(input: {
  result: Record<string, unknown>;
  conversationId: string;
  store: ConnectorFileStore;
  saved?: ConnectorFileSaved;
  maxBytes?: number;
}): Promise<KeptFiles> {
  const maxBytes = input.maxBytes ?? maxUploadBytes;
  const found = findResultFiles(input.result, { maxBytes });
  if (found.files.length === 0) return { result: input.result, parts: [], images: [] };
  const notes: string[] = [];
  const parts: AttachmentPart[] = [];
  const images: ToolImage[] = [];
  for (const file of found.files) {
    if (!file.bytes) {
      notes.push(tooLargeFileNote(file, maxBytes));
      continue;
    }
    const stored = await input.store
      .save({ name: file.name, mime: file.mime, bytes: file.bytes, conversationId: input.conversationId })
      .catch(() => null);
    if (!stored) {
      notes.push(unsavedFileNote(file));
      continue;
    }
    const part: AttachmentPart = {
      type: "attachment",
      fileId: stored.id,
      name: stored.name,
      mime: stored.mime,
      size: stored.size,
      origin: "connector",
    };
    parts.push(part);
    const image = shownImage({ mime: file.mime, bytes: file.bytes });
    if (image) images.push(image);
    notes.push(savedFileNote(part, image !== null));
    await input.saved?.(input.conversationId, part).catch(() => null);
  }
  return { result: found.withNotes(notes), parts, images };
}
