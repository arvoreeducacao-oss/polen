import {
  drivePageTabs,
  drivePageTrail,
  editableArtifactText,
  isEditableArtifactKind,
  type ArtifactKind,
  type DriveBlobRef,
  type DriveManifest,
} from "@polen/shared";

export const maxIndexedChars = 100_000;
export const maxIndexedBlobBytes = 1_000_000;
const minHiddenCodeChars = 2_000;

const textMediaTypes = new Set([
  "application/json",
  "application/xml",
  "application/javascript",
  "application/x-yaml",
  "image/svg+xml",
]);

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function isIndexableBlob(ref: DriveBlobRef): boolean {
  if (ref.size > maxIndexedBlobBytes) return false;
  const mediaType = ref.mediaType.split(";")[0]?.trim().toLowerCase() ?? "";
  return mediaType.startsWith("text/") || textMediaTypes.has(mediaType);
}

function isMarkup(ref: DriveBlobRef): boolean {
  const mediaType = ref.mediaType.split(";")[0]?.trim().toLowerCase() ?? "";
  return mediaType === "text/html" || mediaType === "image/svg+xml" || mediaType === "application/xml";
}

export function visibleText(markup: string): string {
  return markup
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, name: string) => {
      const lower = name.toLowerCase();
      if (lower.startsWith("#x")) return String.fromCodePoint(Number.parseInt(lower.slice(2), 16) || 32);
      if (lower.startsWith("#")) return String.fromCodePoint(Number.parseInt(lower.slice(1), 10) || 32);
      return entities[lower] ?? match;
    });
}

function tidy(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, maxIndexedChars);
}

export function blobText(ref: DriveBlobRef, bytes: Uint8Array, artifactKind: ArtifactKind | null = null): string {
  return blobReading(ref, bytes, artifactKind).text;
}

export function blobReading(
  ref: DriveBlobRef,
  bytes: Uint8Array,
  artifactKind: ArtifactKind | null = null,
): { text: string; source: string; hidesCode: boolean } {
  const source = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (artifactKind && isEditableArtifactKind(artifactKind))
    return { text: tidy(editableArtifactText(artifactKind, source) ?? ""), source, hidesCode: false };
  if (!isMarkup(ref)) return { text: tidy(source), source, hidesCode: false };
  return { text: tidy(visibleText(source)), source, hidesCode: scriptChars(source) > minHiddenCodeChars };
}

function scriptChars(markup: string): number {
  let total = 0;
  for (const match of markup.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) total += match[1]?.length ?? 0;
  return total;
}

export function manifestArtifactKind(manifest: DriveManifest | null): ArtifactKind | null {
  return manifest?.kind === "artifact" ? manifest.artifactKind : null;
}

export function manifestText(manifest: DriveManifest | null): { text: string; blobs: DriveBlobRef[] } {
  if (!manifest) return { text: "", blobs: [] };
  switch (manifest.kind) {
    case "conversation":
      return { text: tidy(manifest.messages.map((message) => message.text).join("\n")), blobs: [] };
    case "project":
      return { text: tidy(`${manifest.description}\n${manifest.instructions}`), blobs: [] };
    case "artifact":
      return { text: "", blobs: isIndexableBlob(manifest.content) ? [manifest.content] : [] };
    case "file":
      return { text: "", blobs: isIndexableBlob(manifest.blob) ? [manifest.blob] : [] };
    case "page": {
      const latest = drivePageTabs.flatMap((tab) => drivePageTrail(manifest, tab).slice(-1));
      return {
        text: tidy(
          latest.flatMap((version) => (version.content.type === "link" ? [version.content.title] : [])).join("\n"),
        ),
        blobs: latest.flatMap((version) =>
          version.content.type !== "link" && isIndexableBlob(version.content.blob) ? [version.content.blob] : [],
        ),
      };
    }
  }
}

export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function searchWords(query: string): string[] {
  const words = foldText(query).match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words)].slice(0, 12);
}

export function prefixQuery(words: string[]): string {
  return words.map((word) => `${word}:*`).join(" & ");
}

export function snippetFor(body: string, words: string[], radius = 110): string {
  const chars = [...body.normalize("NFC")];
  if (chars.length === 0) return "";
  let flat = "";
  const charAt: number[] = [];
  chars.forEach((char, index) => {
    for (const piece of foldText(char)) {
      flat += piece;
      charAt.push(index);
    }
  });
  const hits = words.map((word) => flat.indexOf(word)).filter((at) => at >= 0);
  const center = hits.length > 0 ? (charAt[Math.min(...hits)] ?? 0) : 0;
  const start = Math.max(0, center - radius);
  const end = Math.min(chars.length, center + radius);
  const text = chars.slice(start, end).join("").trim();
  return `${start > 0 ? "…" : ""}${text}${end < chars.length ? "…" : ""}`;
}
