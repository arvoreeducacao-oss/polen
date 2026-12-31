import { z } from "zod";

export const minEmbeddedFileBytes = 1024;
export const maxFileNameChars = 120;

const embeddedFileFields = ["content", "data", "blob"] as const;
const standardBase64 = /^[A-Za-z0-9+/]+={0,2}$/;
const urlSafeBase64 = /^[A-Za-z0-9_-]+={0,2}$/;
const fileExtension = /^\.(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{1,8}$/;
const fallbackMime = "application/octet-stream";

const extensionByMime: Record<string, string> = {
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-excel.sheet.macroenabled.12": ".xlsm",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.oasis.opendocument.spreadsheet": ".ods",
  "text/csv": ".csv",
  "text/tab-separated-values": ".tsv",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "application/vnd.oasis.opendocument.text": ".odt",
  "application/pdf": ".pdf",
  "application/rtf": ".rtf",
  "text/plain": ".txt",
  "text/markdown": ".md",
  "text/html": ".html",
  "application/json": ".json",
  "application/xml": ".xml",
  "application/zip": ".zip",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/svg+xml": ".svg",
};

const OptionalText = z.string().optional().catch(undefined);

const BlobResource = z.object({
  type: z.literal("resource"),
  resource: z.object({
    blob: z.string().min(1),
    mimeType: OptionalText,
    name: OptionalText,
    title: OptionalText,
    uri: OptionalText,
  }),
});

const EmbeddedFileMeta = z.object({
  mimeType: z.string().trim().min(1).max(255),
  title: OptionalText,
  name: OptionalText,
});

export type FoundFile = { name: string; mime: string; size: number; bytes: Buffer | null };

export type ResultFiles = {
  files: FoundFile[];
  withNotes: (notes: readonly string[]) => Record<string, unknown>;
};

type Rewrite = (notes: readonly string[]) => unknown;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readBase64(text: string, maxBytes: number): { size: number; bytes: Buffer | null } | null {
  const compact = text.includes("\n") ? text.replace(/\r?\n/g, "") : text;
  if (compact.length < 4) return null;
  const padding = compact.endsWith("==") ? 2 : compact.endsWith("=") ? 1 : 0;
  if (padding > 0 ? compact.length % 4 !== 0 : compact.length % 4 === 1) return null;
  const encoding = standardBase64.test(compact) ? "base64" : urlSafeBase64.test(compact) ? "base64url" : null;
  if (!encoding) return null;
  const size = Math.floor((compact.length * 3) / 4) - padding;
  return { size, bytes: size > maxBytes ? null : Buffer.from(compact, encoding) };
}

function baseMime(mime: string): string {
  return mime.split(";")[0]!.trim().toLowerCase();
}

function lastSegment(uri: string | undefined): string | null {
  if (!uri) return null;
  const path = uri.split(/[?#]/)[0] ?? "";
  const segment = path.split("/").filter(Boolean).pop() ?? "";
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function connectorFileName(raw: string | null, mime: string): string {
  const last = (raw ?? "").normalize("NFC").split(/[\\/]/).pop() ?? "";
  const printable = Array.from(last)
    .filter((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)
    .join("");
  const cleaned = printable
    .replace(/[<>:"|?*]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+/, "")
    .trim();
  const dot = cleaned.lastIndexOf(".");
  const own = dot > 0 && fileExtension.test(cleaned.slice(dot)) ? cleaned.slice(dot) : "";
  const extension = own || extensionByMime[baseMime(mime)] || "";
  const stem = (own ? cleaned.slice(0, dot) : cleaned)
    .slice(0, maxFileNameChars - extension.length)
    .replace(/[.\s]+$/, "");
  return `${stem || "file"}${extension}`;
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  if (!text.trimStart().startsWith("{")) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function findResultFiles(
  result: Record<string, unknown>,
  limits: { maxBytes: number; minEmbeddedBytes?: number },
): ResultFiles {
  const minEmbeddedBytes = limits.minEmbeddedBytes ?? minEmbeddedFileBytes;
  const files: FoundFile[] = [];
  const byPayload = new Map<string, number>();

  const register = (payload: string, name: string | null, mime: string, minBytes: number): number | null => {
    const known = byPayload.get(payload);
    if (known !== undefined) return known;
    const decoded = readBase64(payload, limits.maxBytes);
    if (!decoded || decoded.size < minBytes) return null;
    const type = baseMime(mime) || fallbackMime;
    files.push({ name: connectorFileName(name, type), mime: type, size: decoded.size, bytes: decoded.bytes });
    byPayload.set(payload, files.length - 1);
    return files.length - 1;
  };

  const embedded = (value: Record<string, unknown>): Rewrite | null => {
    const meta = EmbeddedFileMeta.safeParse(value);
    if (!meta.success) return null;
    for (const field of embeddedFileFields) {
      const payload = value[field];
      if (typeof payload !== "string") continue;
      const at = register(payload, meta.data.title ?? meta.data.name ?? null, meta.data.mimeType, minEmbeddedBytes);
      if (at !== null) return (notes) => ({ ...value, [field]: notes[at] });
    }
    return null;
  };

  const content = Array.isArray(result.content) ? (result.content as unknown[]) : null;
  const contentRewrites = new Map<number, Rewrite>();
  content?.forEach((item, index) => {
    const resource = BlobResource.safeParse(item);
    if (resource.success) {
      const { blob, mimeType, name, title, uri } = resource.data.resource;
      const at = register(blob, name ?? title ?? lastSegment(uri), mimeType ?? fallbackMime, 1);
      if (at !== null) contentRewrites.set(index, (notes) => ({ type: "text", text: notes[at] }));
      return;
    }
    if (!isRecord(item) || item.type !== "text" || typeof item.text !== "string") return;
    const parsed = parseJsonObject(item.text);
    const rewrite = parsed ? embedded(parsed) : null;
    if (rewrite) contentRewrites.set(index, (notes) => ({ ...item, text: JSON.stringify(rewrite(notes)) }));
  });
  const structuredRewrite = isRecord(result.structuredContent) ? embedded(result.structuredContent) : null;

  return {
    files,
    withNotes: (notes) => ({
      ...result,
      ...(content ? { content: content.map((item, index) => contentRewrites.get(index)?.(notes) ?? item) } : {}),
      ...(structuredRewrite ? { structuredContent: structuredRewrite(notes) } : {}),
    }),
  };
}
