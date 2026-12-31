export type DeckTextRun = {
  text: string;
  bold: boolean;
  italic: boolean;
  href: string | null;
};

export type DeckParagraph = {
  bullet: boolean;
  runs: DeckTextRun[];
};

const bulletPattern = /^\s*(?:[-*•])\s+/;
const allowedLinkPattern = /^(?:https?:\/\/|mailto:)/i;

export function isAllowedDeckLink(href: string): boolean {
  return allowedLinkPattern.test(href.trim());
}

type InlineStyle = { bold: boolean; italic: boolean };

function pushRun(runs: DeckTextRun[], text: string, style: InlineStyle, href: string | null): void {
  if (!text) return;
  const last = runs.at(-1);
  if (last && last.bold === style.bold && last.italic === style.italic && last.href === href) {
    last.text += text;
    return;
  }
  runs.push({ text, bold: style.bold, italic: style.italic, href });
}

function closingIndex(source: string, marker: string, from: number): number {
  let index = source.indexOf(marker, from);
  while (index >= 0) {
    if (index > from) return index;
    index = source.indexOf(marker, index + 1);
  }
  return -1;
}

const wordCharacter = /[\p{L}\p{N}]/u;

function opensEmphasis(source: string, index: number): boolean {
  if (source[index] !== "_") return true;
  const before = source[index - 1];
  return before === undefined || !wordCharacter.test(before);
}

function closingEmphasis(source: string, marker: string, from: number): number {
  let index = closingIndex(source, marker, from);
  while (index > 0) {
    const after = source[index + 1];
    const doubled = after === marker;
    const boundary = marker !== "_" || after === undefined || !wordCharacter.test(after);
    if (!doubled && boundary) return index;
    index = closingIndex(source, marker, index + 1);
  }
  return -1;
}

function matchingParen(source: string, open: number): number {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "(") depth += 1;
    if (source[index] === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function parseInline(source: string, style: InlineStyle, href: string | null, runs: DeckTextRun[]): void {
  let plain = "";
  let index = 0;
  const flush = () => {
    pushRun(runs, plain, style, href);
    plain = "";
  };
  while (index < source.length) {
    const char = source[index] ?? "";
    if (char === "\\" && index + 1 < source.length) {
      plain += source[index + 1];
      index += 2;
      continue;
    }
    if (source.startsWith("**", index)) {
      const end = closingIndex(source, "**", index + 2);
      if (end > 0) {
        flush();
        parseInline(source.slice(index + 2, end), { ...style, bold: true }, href, runs);
        index = end + 2;
        continue;
      }
    }
    if ((char === "*" || char === "_") && source[index + 1] !== char && opensEmphasis(source, index)) {
      const end = closingEmphasis(source, char, index + 1);
      if (end > 0) {
        flush();
        parseInline(source.slice(index + 1, end), { ...style, italic: true }, href, runs);
        index = end + 1;
        continue;
      }
    }
    if (char === "[" && href === null) {
      const labelEnd = source.indexOf("](", index + 1);
      const urlEnd = labelEnd > 0 ? matchingParen(source, labelEnd + 1) : -1;
      if (labelEnd > 0 && urlEnd > 0) {
        const label = source.slice(index + 1, labelEnd);
        const url = source.slice(labelEnd + 2, urlEnd).trim();
        flush();
        parseInline(label, style, isAllowedDeckLink(url) ? url : null, runs);
        index = urlEnd + 1;
        continue;
      }
    }
    plain += char;
    index += 1;
  }
  flush();
}

export function parseDeckText(text: string): DeckParagraph[] {
  const paragraphs: DeckParagraph[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const bullet = bulletPattern.test(line);
    const content = bullet ? line.replace(bulletPattern, "") : line.trim();
    const runs: DeckTextRun[] = [];
    parseInline(content, { bold: false, italic: false }, null, runs);
    if (runs.length > 0) paragraphs.push({ bullet, runs });
  }
  return paragraphs;
}

export function deckTextPlain(text: string): string {
  return parseDeckText(text)
    .map((paragraph) => paragraph.runs.map((run) => run.text).join(""))
    .join("\n");
}

export function deckTextLines(text: string): string[] {
  return parseDeckText(text).map((paragraph) => paragraph.runs.map((run) => run.text).join(""));
}
