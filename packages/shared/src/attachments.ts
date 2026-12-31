const megabyte = 1024 * 1024;

export const maxAttachmentBytes = 30 * megabyte;
export const maxImageAttachmentBytes = 5 * megabyte;
export const attachmentSniffBytes = 8192;

export const attachmentKinds = ["image", "pdf", "word", "spreadsheet", "presentation", "zip", "text"] as const;
export type AttachmentKind = (typeof attachmentKinds)[number];

export type AttachmentRefusal =
  | { reason: "too_large"; kind: AttachmentKind; limitBytes: number }
  | { reason: "old_format"; newerExtension: ".docx" | ".pptx" }
  | { reason: "unsupported" };

export type AttachmentCandidate = { name: string; type: string; size: number };

export const modelImageMimes: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export function modelImageType(mediaType: string): string | null {
  const base = mediaType.split(";")[0]?.trim().toLowerCase() ?? "";
  return modelImageMimes.has(base) ? base : null;
}

const imageExtensions = /\.(png|jpe?g|gif|webp)$/i;
const wordMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const presentationMime = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const spreadsheetMimes = new Set([
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel.sheet.macroEnabled.12",
  "application/vnd.ms-excel",
  "application/vnd.oasis.opendocument.spreadsheet",
]);
const zipMimes = new Set(["application/zip", "application/x-zip-compressed", "application/x-zip"]);
const textMimes = new Set([
  "application/json",
  "application/xml",
  "application/javascript",
  "application/x-javascript",
  "application/typescript",
  "application/x-sh",
  "application/x-yaml",
  "application/yaml",
  "application/toml",
  "application/sql",
  "application/x-sql",
  "application/graphql",
  "application/ld+json",
  "application/x-ndjson",
  "image/svg+xml",
]);
export const textFileExtensions =
  /\.(txt|text|md|markdown|mdx|csv|tsv|json|jsonl|ndjson|yaml|yml|xml|svg|html|htm|css|scss|sass|less|js|mjs|cjs|jsx|ts|mts|cts|tsx|vue|svelte|astro|py|rb|go|rs|java|kt|kts|scala|swift|m|mm|c|h|cc|cpp|hpp|cs|fs|php|pl|r|lua|dart|ex|exs|erl|hs|clj|sql|graphql|gql|proto|prisma|sh|bash|zsh|fish|ps1|bat|toml|ini|cfg|conf|env|properties|gradle|tf|hcl|dockerfile|makefile|log|tex|rst|org|srt|vtt|ics|patch|diff|lock)$/i;
const textFileNames = /^(dockerfile|makefile|procfile|gemfile|rakefile|license|readme|changelog|\.[a-z0-9_.-]+)$/i;

export function attachmentKind(file: { name: string; type: string }): AttachmentKind | null {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  if (modelImageMimes.has(type) || imageExtensions.test(name)) return "image";
  if (type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (type === wordMime || name.endsWith(".docx")) return "word";
  if (type === presentationMime || name.endsWith(".pptx")) return "presentation";
  if (spreadsheetMimes.has(type) || /\.(xlsx|xlsm|xls|ods)$/.test(name)) return "spreadsheet";
  if (zipMimes.has(type) || name.endsWith(".zip")) return "zip";
  if (type.startsWith("text/") || textMimes.has(type) || textFileExtensions.test(name) || textFileNames.test(name))
    return "text";
  return null;
}

export function looksLikeText(head: Uint8Array): boolean {
  if (head.byteLength === 0) return true;
  if (head.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(head, { stream: true });
    return true;
  } catch {
    return false;
  }
}

function oldFormat(name: string): ".docx" | ".pptx" | null {
  if (/\.(doc|dot)$/i.test(name)) return ".docx";
  if (/\.(ppt|pps|pot)$/i.test(name)) return ".pptx";
  return null;
}

function refusedByType(file: { name: string; type: string }): boolean {
  const type = file.type.toLowerCase();
  return type.startsWith("video/") || type.startsWith("audio/") || type.startsWith("image/");
}

export function attachmentLimit(kind: AttachmentKind): number {
  return kind === "image" ? maxImageAttachmentBytes : maxAttachmentBytes;
}

export function checkAttachment(file: AttachmentCandidate, head: Uint8Array | null): AttachmentRefusal | null {
  const known = attachmentKind(file);
  const kind = known ?? (!refusedByType(file) && head && looksLikeText(head) ? "text" : null);
  if (!kind) {
    const newerExtension = oldFormat(file.name);
    return newerExtension ? { reason: "old_format", newerExtension } : { reason: "unsupported" };
  }
  const limitBytes = attachmentLimit(kind);
  return file.size > limitBytes ? { reason: "too_large", kind, limitBytes } : null;
}
