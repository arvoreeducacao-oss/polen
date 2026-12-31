import { withoutHiddenSecrets } from "@polen/shared";
import { z } from "zod";

const maxLineLength = 160;

const TextParts = z.array(z.object({ type: z.string(), text: z.string().optional().catch(undefined) }));

function withoutMarks(line: string): string {
  return withoutHiddenSecrets(line)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)+/, "")
    .replace(/(\*\*|__|~~|`+)/g, "")
    .replace(/(^|\s)[*_](\S(?:.*?\S)?)[*_](?=\s|[.,;:!?)]|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

export function plainLine(text: string): string | null {
  let fenced = false;
  for (const raw of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(raw)) {
      fenced = !fenced;
      continue;
    }
    if (fenced || /^\s*\|/.test(raw) || /^\s*(?:[-*_]\s*){3,}$/.test(raw)) continue;
    const line = withoutMarks(raw);
    if (!line) continue;
    return line.length > maxLineLength ? `${line.slice(0, maxLineLength - 1).trimEnd()}…` : line;
  }
  return null;
}

export function answerLine(partsJson: string): string | null {
  try {
    const parts = TextParts.safeParse(JSON.parse(partsJson));
    if (!parts.success) return null;
    for (const part of parts.data.toReversed()) {
      const line = part.type === "text" && part.text ? plainLine(part.text) : null;
      if (line) return line;
    }
    return null;
  } catch {
    return null;
  }
}
