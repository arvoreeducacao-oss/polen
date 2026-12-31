import { polenFileIdOf, polenFileUrl } from "../file-links.ts";
import {
  documentCellContent,
  inlineImageId,
  isDocumentTable,
  listBlockTypes,
  type DocumentBlock,
  type DocumentContent,
  type DocumentInline,
  type DocumentTable,
  type DocumentText,
} from "./document.ts";
import { isDocumentColor } from "./document-colors.ts";
import { tableGrid } from "./document-table-grid.ts";

const wordCharacter = /[\p{L}\p{N}]/u;

function escapeText(text: string): string {
  let escaped = "";
  for (let index = 0; index < text.length; index += 1) {
    const character = text.charAt(index);
    if ("\\*`[]~|".includes(character)) {
      escaped += `\\${character}`;
    } else if (character === "_") {
      const before = text.charAt(index - 1);
      const after = text.charAt(index + 1);
      escaped += wordCharacter.test(before) && wordCharacter.test(after) ? "_" : "\\_";
    } else if (character === "<" && /[A-Za-z/!?]/.test(text.charAt(index + 1))) {
      escaped += "\\<";
    } else {
      escaped += character;
    }
  }
  return escaped;
}

function escapeLineStart(line: string): string {
  const ordered = /^(\s*\d+)([.)])(?=\s|$)/.exec(line);
  if (ordered) return `${ordered[1]}\\${ordered[2]}${line.slice(ordered[0].length)}`;
  return line.replace(/^(\s*)([#>+=]|-(?=\s|$))/, "$1\\$2");
}

type Marks = {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  underline: boolean;
  textColor: string;
  backgroundColor: string;
};

function colorOf(value: unknown): string {
  return typeof value === "string" && isDocumentColor(value) ? value : "default";
}

function marksOf(text: DocumentText, tags: boolean): Marks {
  const styles = text.styles ?? {};
  return {
    bold: styles.bold === true,
    italic: styles.italic === true,
    strike: styles.strike === true,
    code: styles.code === true,
    underline: tags && styles.underline === true,
    textColor: tags ? colorOf(styles.textColor) : "default",
    backgroundColor: tags ? colorOf(styles.backgroundColor) : "default",
  };
}

function sameMarks(left: Marks, right: Marks): boolean {
  return (Object.keys(left) as (keyof Marks)[]).every((key) => left[key] === right[key]);
}

function styleTags(marks: Marks): { open: string; close: string } {
  const tags = [
    marks.textColor !== "default" ? { open: `<span data-color="${marks.textColor}">`, close: "</span>" } : null,
    marks.backgroundColor !== "default"
      ? { open: `<mark data-color="${marks.backgroundColor}">`, close: "</mark>" }
      : null,
    marks.underline ? { open: "<u>", close: "</u>" } : null,
  ].filter((tag) => tag !== null);
  return {
    open: tags.map((tag) => tag.open).join(""),
    close: tags
      .map((tag) => tag.close)
      .reverse()
      .join(""),
  };
}

function codeSpan(text: string): string {
  const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), (match) => match[0].length));
  const fence = "`".repeat(longest + 1);
  const padded = text.startsWith("`") || text.endsWith("`") ? ` ${text} ` : text;
  return `${fence}${padded}${fence}`;
}

function renderRuns(texts: DocumentText[], tags = false): string {
  const runs: { text: string; marks: Marks }[] = [];
  for (const text of texts) {
    const marks = marksOf(text, tags);
    const last = runs.at(-1);
    if (last && sameMarks(last.marks, marks)) last.text += text.text;
    else runs.push({ text: text.text, marks });
  }
  return runs
    .map(({ text, marks }) => {
      if (!text) return "";
      const outer = styleTags(marks);
      if (marks.code) return `${outer.open}${codeSpan(text)}${outer.close}`;
      const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
      const [lead, core, trail] = [match?.[1] ?? "", match?.[2] ?? text, match?.[3] ?? ""];
      if (!core) return text;
      const wrap = `${marks.strike ? "~~" : ""}${marks.bold ? "**" : ""}${marks.italic ? "*" : ""}`;
      const close = wrap.split("").reverse().join("");
      return `${lead}${outer.open}${wrap}${escapeText(core)}${close}${outer.close}${trail}`;
    })
    .join("");
}

function linkTarget(href: string): string {
  return /[\s()<>]/.test(href) ? `<${href.replaceAll("<", "%3C").replaceAll(">", "%3E")}>` : href;
}

export type MentionStyle = "name" | "link";

export const personLinkPrefix = "person:";

function mentionMarkdown(name: string, personId: string, style: MentionStyle): string {
  const label = `@${escapeText(name)}`;
  return style === "link" ? `[${label}](${personLinkPrefix}${personId})` : label;
}

export function inlineMarkdown(
  content: DocumentInline[],
  mentions: MentionStyle = "name",
  imageSource?: ImageSource,
  tags = false,
): string {
  const parts: string[] = [];
  let pending: DocumentText[] = [];
  const flush = () => {
    if (pending.length) parts.push(renderRuns(pending, tags));
    pending = [];
  };
  for (const inline of content) {
    const imageId = inlineImageId(inline);
    if (imageId && inline.type === "text") {
      flush();
      const source = imageSource ? imageSource(imageId) : polenFileUrl(imageId);
      parts.push(source === null ? escapeText(inline.text) : `![${escapeText(inline.text)}](${source})`);
      continue;
    }
    if (inline.type === "text") {
      pending.push(inline);
      continue;
    }
    flush();
    if (inline.type === "mention") {
      parts.push(mentionMarkdown(inline.props.name, inline.props.personId, mentions));
      continue;
    }
    parts.push(`[${renderRuns(inline.content, tags) || escapeText(inline.href)}](${linkTarget(inline.href)})`);
  }
  flush();
  return parts.join("");
}

function inlineLines(content: DocumentInline[], mentions: MentionStyle, tags = false): string[] {
  return inlineMarkdown(content, mentions, undefined, tags)
    .split("\n")
    .map((line, index, lines) => (index < lines.length - 1 ? `${escapeLineStart(line)}\\` : escapeLineStart(line)));
}

function plainCode(content: DocumentBlock["content"]): string {
  if (!content || isDocumentTable(content)) return "";
  return content.map((inline) => (inline.type === "text" ? inline.text : "")).join("");
}

function tableMarkdown(
  table: DocumentTable,
  mentions: MentionStyle,
  imageSource?: ImageSource,
  tags = false,
): string[] {
  const rows = tableGrid(table).slots.map((line) =>
    line.map((slot) => {
      if (slot?.kind !== "cell") return "";
      const text = inlineMarkdown(documentCellContent(slot.cell), mentions, imageSource, tags).replaceAll("\n", " ");
      const merged = slot.rows > 1 || slot.columns > 1;
      return tags && merged ? `${text} {merged rows=${slot.rows} columns=${slot.columns}}`.trim() : text;
    }),
  );
  const width = Math.max(1, ...rows.map((row) => row.length));
  const line = (cells: string[]) =>
    `| ${Array.from({ length: width }, (_, index) => cells[index]?.trim() || " ").join(" | ")} |`;
  const [header = [], ...body] = rows;
  return [line(header), `| ${Array.from({ length: width }, () => "---").join(" | ")} |`, ...body.map(line)];
}

function headingLevel(block: DocumentBlock): number {
  const level = Number(block.props?.level ?? 1);
  return Number.isInteger(level) ? Math.min(6, Math.max(1, level)) : 1;
}

export type ImageSource = (fileId: string) => string | null;

function imageMarkdown(block: DocumentBlock, imageSource: ImageSource | undefined): string[] {
  const url = typeof block.props?.url === "string" ? block.props.url : "";
  const caption = typeof block.props?.caption === "string" ? block.props.caption.replace(/\s+/g, " ").trim() : "";
  const fileId = polenFileIdOf(url);
  if (!fileId) return caption ? [escapeText(caption)] : [];
  const source = imageSource ? imageSource(fileId) : url;
  if (source === null) return caption ? [escapeText(caption)] : [];
  return [`![${escapeText(caption)}](${source})`];
}

export type BlockMarkdownOptions = { imageSource?: ImageSource; mentions?: MentionStyle; styleTags?: boolean };

export function blockMarkdownLines(
  block: DocumentBlock,
  ordinal: number,
  options: BlockMarkdownOptions = {},
): string[] {
  const { imageSource, mentions = "name", styleTags: tags = false } = options;
  const content = block.content;
  const inline = content && !isDocumentTable(content) ? content : [];
  switch (block.type) {
    case "heading": {
      const [first = "", ...rest] = inlineLines(inline, mentions, tags);
      return [`${"#".repeat(headingLevel(block))} ${first}`.trimEnd(), ...rest];
    }
    case "quote":
      return inlineLines(inline, mentions, tags).map((line) => `> ${line}`.trimEnd());
    case "bulletListItem":
    case "toggleListItem":
      return prefixLines("- ", inlineLines(inline, mentions, tags));
    case "numberedListItem":
      return prefixLines(`${ordinal}. `, inlineLines(inline, mentions, tags));
    case "checkListItem":
      return prefixLines(block.props?.checked === true ? "- [x] " : "- [ ] ", inlineLines(inline, mentions, tags));
    case "codeBlock": {
      const code = plainCode(content);
      const longest = Math.max(2, ...Array.from(code.matchAll(/`{3,}/g), (match) => match[0].length));
      const fence = "`".repeat(longest + 1);
      const language = typeof block.props?.language === "string" ? block.props.language.replace(/[^\w+#.-]/g, "") : "";
      return [`${fence}${language === "text" ? "" : language}`, ...code.split("\n"), fence];
    }
    case "table":
      return isDocumentTable(content) ? tableMarkdown(content, mentions, imageSource, tags) : [];
    case "image":
      return imageMarkdown(block, imageSource);
    case "divider":
      return ["---"];
    case "paragraph":
      return inlineLines(inline, mentions, tags);
  }
}

function prefixLines(marker: string, lines: string[]): string[] {
  const pad = " ".repeat(marker.length);
  return lines.map((line, index) => (index === 0 ? `${marker}${line}`.trimEnd() : `${pad}${line}`));
}

export function listMarkerWidth(block: DocumentBlock, ordinal: number): number {
  return block.type === "numberedListItem" ? `${ordinal}. `.length : 2;
}

export function numberedOrdinals(blocks: DocumentBlock[]): number[] {
  const ordinals: number[] = [];
  let next = 1;
  blocks.forEach((block, index) => {
    if (block.type !== "numberedListItem") {
      ordinals.push(0);
      return;
    }
    const start = Number(block.props?.start);
    if (blocks[index - 1]?.type !== "numberedListItem") next = Number.isInteger(start) && start > 0 ? start : 1;
    ordinals.push(next);
    next += 1;
  });
  return ordinals;
}

function sameList(left: DocumentBlock | undefined, right: DocumentBlock): boolean {
  return !!left && listBlockTypes.has(left.type) && left.type === right.type;
}

function blocksMarkdown(blocks: DocumentBlock[], indent: string, options: BlockMarkdownOptions): string[] {
  const lines: string[] = [];
  const ordinals = numberedOrdinals(blocks);
  blocks.forEach((block, index) => {
    if (index > 0 && !sameList(blocks[index - 1], block)) lines.push("");
    const ordinal = ordinals[index] ?? 1;
    lines.push(...blockMarkdownLines(block, ordinal, options).map((line) => (line ? `${indent}${line}` : line)));
    if (!block.children?.length) return;
    if (listBlockTypes.has(block.type)) {
      lines.push(...blocksMarkdown(block.children, indent + " ".repeat(listMarkerWidth(block, ordinal)), options));
    } else {
      lines.push("", ...blocksMarkdown(block.children, indent, options));
    }
  });
  return lines;
}

export function documentToMarkdown(content: DocumentContent, options: BlockMarkdownOptions = {}): string {
  const lines = blocksMarkdown(content.blocks, "", options);
  return `${lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()}\n`;
}
