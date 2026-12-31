import { unzipSync } from "fflate";
import { attachmentKind, attachmentSniffBytes, looksLikeText } from "@polen/shared";
import { importPptx } from "../areas/work/editable/presentation/pptx-import.ts";
import { extractText } from "../areas/work/projects/extract.ts";
import { zipInflatesWithin } from "./zip-limits.ts";

export const maxAttachmentTextChars = 400 * 1024;
const maxListedZipEntries = 300;
const maxInlinedZipEntryBytes = 100 * 1024;
const maxInlinedZipBytes = 300 * 1024;

export function clipAttachmentText(text: string): string {
  if (text.length <= maxAttachmentTextChars) return text;
  return `${text.slice(0, maxAttachmentTextChars)}\n[The file continues; only the first part was attached.]`;
}

function safeEntryName(name: string): string {
  return Array.from(name, (character) =>
    character.charCodeAt(0) < 32 || character === '"' || character === "<" || character === ">" ? "_" : character,
  )
    .join("")
    .slice(0, 300);
}

export async function documentText(
  file: { name: string; mime: string },
  bytes: Uint8Array,
): Promise<{ text: string; pages: number | null } | null> {
  try {
    const extracted = await extractText(file, bytes);
    if (!extracted || !extracted.text.trim()) return null;
    return { text: clipAttachmentText(extracted.text), pages: extracted.pages };
  } catch {
    return null;
  }
}

export function presentationText(name: string, bytes: Uint8Array): string | null {
  let imported: ReturnType<typeof importPptx>;
  try {
    imported = importPptx(bytes, name);
  } catch {
    return null;
  }
  const lines = [
    `PowerPoint presentation "${safeEntryName(name)}" with ${imported.slides.length} slides, read as the text of each slide.`,
  ];
  imported.slides.forEach((slide, index) => {
    lines.push("", `Slide ${index + 1}`);
    for (const element of slide.elements) {
      const text = element.text?.trim();
      if (text) lines.push(text);
      if (element.table) {
        for (const row of [element.table.header, ...(element.table.rows ?? [])]) lines.push(row.join(" | "));
      }
    }
    if (slide.notes.trim()) lines.push(`Speaker notes: ${slide.notes.trim()}`);
  });
  if (imported.dropped.slides > 0) lines.push("", `${imported.dropped.slides} more slides are not shown here.`);
  return clipAttachmentText(lines.join("\n"));
}

export function zipText(name: string, bytes: Uint8Array): string | null {
  if (!zipInflatesWithin(bytes)) return null;
  const entries: { name: string; size: number }[] = [];
  let budget = maxInlinedZipBytes;
  let inlined: Record<string, Uint8Array>;
  try {
    inlined = unzipSync(bytes, {
      filter: (entry) => {
        if (entry.name.endsWith("/")) return false;
        entries.push({ name: entry.name, size: entry.originalSize });
        const wanted =
          attachmentKind({ name: entry.name, type: "" }) === "text" &&
          entry.originalSize <= maxInlinedZipEntryBytes &&
          entry.originalSize <= budget;
        if (wanted) budget -= entry.originalSize;
        return wanted;
      },
    });
  } catch {
    return null;
  }
  const lines = [`Zip archive "${safeEntryName(name)}" with ${entries.length} files.`, "", "Files:"];
  for (const entry of entries.slice(0, maxListedZipEntries)) {
    lines.push(`- ${safeEntryName(entry.name)} (${entry.size} bytes)`);
  }
  if (entries.length > maxListedZipEntries) lines.push(`… ${entries.length - maxListedZipEntries} more files.`);
  const decoder = new TextDecoder("utf-8", { fatal: false });
  for (const [entryName, data] of Object.entries(inlined)) {
    if (!looksLikeText(data.subarray(0, attachmentSniffBytes))) continue;
    lines.push("", `<file name="${safeEntryName(entryName)}">`, decoder.decode(data), "</file>");
  }
  lines.push(
    "",
    "Only text and code files up to 100 KB each were read. Documents, spreadsheets and images inside the archive were not opened; ask the person to attach any of them on its own.",
  );
  return clipAttachmentText(lines.join("\n"));
}
