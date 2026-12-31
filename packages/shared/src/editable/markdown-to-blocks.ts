import type { Definition, List, ListItem, Nodes, PhrasingContent, RootContent, Table } from "mdast";
import { polenFileIdOf, polenFileUrl } from "../file-links.ts";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { personLinkPrefix } from "./document-markdown.ts";
import { imageCell } from "./document-table.ts";
import { isDocumentColor } from "./document-colors.ts";
import {
  isSafeDocumentLink,
  type DocumentBlock,
  type DocumentBlockType,
  type DocumentInline,
  type DocumentMention,
  type DocumentProps,
  type DocumentTable,
  type DocumentText,
} from "./document.ts";

type TextStyles = {
  bold?: true;
  italic?: true;
  strike?: true;
  code?: true;
  underline?: true;
  textColor?: string;
  backgroundColor?: string;
};

type OpenTag = { tag: "u" | "span" | "mark"; before: TextStyles };

const underlineTag = /^<u>$/i;
const colorTag = /^<(span|mark) data-color="([a-z]+)">$/i;
const closingTag = /^<\/(u|span|mark)>$/i;

function openStyleTag(html: string, styles: TextStyles): { tag: OpenTag["tag"]; styles: TextStyles } | null {
  const value = html.trim();
  if (underlineTag.test(value)) return { tag: "u", styles: { ...styles, underline: true } };
  const colored = colorTag.exec(value);
  const tag = colored?.[1]?.toLowerCase();
  const color = colored?.[2]?.toLowerCase();
  if (!color || !isDocumentColor(color) || color === "default") return null;
  if (tag === "span") return { tag: "span", styles: { ...styles, textColor: color } };
  if (tag === "mark") return { tag: "mark", styles: { ...styles, backgroundColor: color } };
  return null;
}

type Context = { definitions: Map<string, Definition>; inCell?: boolean };

function sameStyles(left: DocumentText["styles"], right: TextStyles): boolean {
  const leftKeys = Object.keys(left ?? {}).sort();
  const rightKeys = Object.keys(right).sort();
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every((key, index) => key === rightKeys[index] && left?.[key] === (right as Record<string, unknown>)[key])
  );
}

function pushText(out: DocumentInline[], text: string, styles: TextStyles): void {
  if (!text) return;
  const last = out.at(-1);
  if (last?.type === "text" && sameStyles(last.styles, styles)) {
    last.text += text;
    return;
  }
  out.push({ type: "text", text, styles: { ...styles } });
}

function linkTexts(content: DocumentInline[]): DocumentText[] {
  return content.flatMap((inline) => {
    if (inline.type === "text") return [inline];
    if (inline.type === "mention") return [{ type: "text" as const, text: `@${inline.props.name}`, styles: {} }];
    return inline.content;
  });
}

export const pendingMentionId = "";

const mentionByName = /@\[([^\]\n]{1,200})\]/g;

function mentionOf(personId: string, name: string): DocumentMention {
  return { type: "mention", props: { personId, name: name.trim() } };
}

function pushTextWithMentions(out: DocumentInline[], text: string, styles: TextStyles): void {
  let last = 0;
  for (const match of text.matchAll(mentionByName)) {
    const name = match[1]?.trim() ?? "";
    if (!name) continue;
    pushText(out, text.slice(last, match.index), styles);
    out.push(mentionOf(pendingMentionId, name));
    last = match.index + match[0].length;
  }
  pushText(out, text.slice(last), styles);
}

const personIdShape = /^[A-Za-z0-9_-]{8,64}$/;

function personMention(href: string, content: DocumentInline[]): DocumentMention | null {
  if (!href.startsWith(personLinkPrefix)) return null;
  const personId = href.slice(personLinkPrefix.length);
  const name = linkTexts(content)
    .map((text) => text.text)
    .join("")
    .replace(/^@/, "")
    .trim();
  return personIdShape.test(personId) && name ? mentionOf(personId, name) : null;
}

function pushLink(
  out: DocumentInline[],
  href: string,
  content: DocumentInline[],
  fallback: string,
  styles: TextStyles,
) {
  const texts = linkTexts(content);
  if (!isSafeDocumentLink(href)) {
    if (texts.length === 0) pushText(out, fallback, styles);
    for (const text of texts) pushText(out, text.text, (text.styles ?? {}) as TextStyles);
    return;
  }
  out.push({ type: "link", href, content: texts.length ? texts : [{ type: "text", text: fallback, styles: {} }] });
}

function phrasing(nodes: PhrasingContent[], outer: TextStyles, out: DocumentInline[], context: Context): void {
  let styles = outer;
  const open: OpenTag[] = [];
  for (const node of nodes) {
    if (node.type === "html") {
      const opened = openStyleTag(node.value, styles);
      if (opened) {
        open.push({ tag: opened.tag, before: styles });
        styles = opened.styles;
        continue;
      }
      const closed = closingTag.exec(node.value.trim())?.[1]?.toLowerCase();
      const last = open.at(-1);
      if (closed && last?.tag === closed) {
        open.pop();
        styles = last.before;
        continue;
      }
    }
    switch (node.type) {
      case "text":
        pushTextWithMentions(out, node.value, styles);
        break;
      case "strong":
        phrasing(node.children, { ...styles, bold: true }, out, context);
        break;
      case "emphasis":
        phrasing(node.children, { ...styles, italic: true }, out, context);
        break;
      case "delete":
        phrasing(node.children, { ...styles, strike: true }, out, context);
        break;
      case "inlineCode":
        pushText(out, node.value, { code: true });
        break;
      case "break":
        pushText(out, "\n", styles);
        break;
      case "link": {
        const content: DocumentInline[] = [];
        phrasing(node.children, styles, content, context);
        const mention = personMention(node.url, content);
        if (mention) out.push(mention);
        else pushLink(out, node.url, content, node.url, styles);
        break;
      }
      case "linkReference": {
        const content: DocumentInline[] = [];
        phrasing(node.children, styles, content, context);
        const definition = context.definitions.get(node.identifier);
        if (definition) pushLink(out, definition.url, content, definition.url, styles);
        else for (const inline of linkTexts(content)) pushText(out, inline.text, styles);
        break;
      }
      case "image": {
        const fileId = context.inCell ? polenFileIdOf(node.url) : null;
        if (fileId) out.push(...imageCell(fileId, node.alt ?? ""));
        else pushLink(out, node.url, [], node.alt || node.url, styles);
        break;
      }
      case "imageReference": {
        const definition = context.definitions.get(node.identifier);
        if (definition) pushLink(out, definition.url, [], node.alt || definition.url, styles);
        else pushText(out, node.alt ?? "", styles);
        break;
      }
      case "html":
        pushText(out, node.value, styles);
        break;
      case "footnoteReference":
        pushText(out, `[^${node.label ?? node.identifier}]`, styles);
        break;
      default:
        break;
    }
  }
}

function inline(nodes: PhrasingContent[], context: Context): DocumentInline[] {
  const out: DocumentInline[] = [];
  phrasing(nodes, {}, out, context);
  return out;
}

function block(type: DocumentBlockType, content?: DocumentInline[], props?: DocumentProps): DocumentBlock {
  return {
    id: globalThis.crypto.randomUUID(),
    type,
    ...(props ? { props } : {}),
    ...(content ? { content } : {}),
    children: [],
  };
}

export const artifactImagePrefix = "artifact:";

const artifactIdShape = /^art_[0-9a-z]{16}$/;

export function placedImageUrl(url: string): string | null {
  const fileId = polenFileIdOf(url);
  if (fileId) return polenFileUrl(fileId);
  const artifactId = url.startsWith(artifactImagePrefix) ? url.slice(artifactImagePrefix.length) : url;
  return artifactIdShape.test(artifactId) ? `${artifactImagePrefix}${artifactId}` : null;
}

function imageBlock(url: string, alt: string): DocumentBlock {
  const caption = alt.replace(/\s+/g, " ").trim().slice(0, 500);
  return block("image", undefined, { url, caption, name: caption });
}

function paragraphBlocks(nodes: PhrasingContent[], context: Context): DocumentBlock[] {
  const blocks: DocumentBlock[] = [];
  let pending: PhrasingContent[] = [];
  const flush = () => {
    const content = inline(pending, context);
    if (content.some((part) => part.type !== "text" || part.text.trim())) blocks.push(block("paragraph", content));
    pending = [];
  };
  for (const node of nodes) {
    const placed = node.type === "image" ? placedImageUrl(node.url) : null;
    if (node.type === "image" && placed) {
      flush();
      blocks.push(imageBlock(placed, node.alt ?? ""));
    } else {
      pending.push(node);
    }
  }
  if (pending.length > 0 || blocks.length === 0) flush();
  if (blocks.length === 0) blocks.push(block("paragraph", []));
  return blocks;
}

function listItem(list: List, item: ListItem, index: number, context: Context): DocumentBlock {
  const [first, ...rest] = item.children;
  const leadsWithText = first?.type === "paragraph";
  const [lead, ...placed] = leadsWithText ? paragraphBlocks(first.children, context) : [];
  const content = lead?.type === "paragraph" && Array.isArray(lead.content) ? lead.content : [];
  const nested = [
    ...(lead && lead.type !== "paragraph" ? [lead] : []),
    ...placed,
    ...convert(leadsWithText ? rest : item.children, context),
  ];
  let result: DocumentBlock;
  if (typeof item.checked === "boolean") {
    result = block("checkListItem", content, { checked: item.checked });
  } else if (list.ordered) {
    const start = index === 0 && typeof list.start === "number" && list.start !== 1 ? { start: list.start } : undefined;
    result = block("numberedListItem", content, start);
  } else {
    result = block("bulletListItem", content);
  }
  result.children = nested;
  return result;
}

function table(node: Table, context: Context): DocumentBlock {
  const width = Math.max(1, ...node.children.map((row) => row.children.length));
  const content: DocumentTable = {
    type: "tableContent",
    columnWidths: Array.from({ length: width }, () => null),
    headerRows: 1,
    rows: node.children.map((row) => ({
      cells: Array.from({ length: width }, (_, index) => ({
        type: "tableCell" as const,
        content: inline(row.children[index]?.children ?? [], { ...context, inCell: true }),
      })),
    })),
  };
  return { id: globalThis.crypto.randomUUID(), type: "table", content, children: [] };
}

function convert(nodes: RootContent[], context: Context): DocumentBlock[] {
  const blocks: DocumentBlock[] = [];
  for (const node of nodes) {
    switch (node.type) {
      case "heading":
        blocks.push(block("heading", inline(node.children, context), { level: node.depth }));
        break;
      case "paragraph":
        blocks.push(...paragraphBlocks(node.children, context));
        break;
      case "blockquote":
        for (const child of node.children) {
          if (child.type === "paragraph" || child.type === "heading") {
            blocks.push(block("quote", inline(child.children, context)));
          } else {
            blocks.push(...convert([child], context));
          }
        }
        break;
      case "list":
        node.children.forEach((item, index) => blocks.push(listItem(node, item, index, context)));
        break;
      case "code":
        blocks.push(
          block("codeBlock", [{ type: "text", text: node.value, styles: {} }], { language: node.lang ?? "text" }),
        );
        break;
      case "thematicBreak":
        blocks.push(block("divider"));
        break;
      case "table":
        blocks.push(table(node, context));
        break;
      case "html":
        blocks.push(block("paragraph", [{ type: "text", text: node.value, styles: {} }]));
        break;
      case "footnoteDefinition":
        blocks.push(block("paragraph", [{ type: "text", text: `[^${node.label ?? node.identifier}]:`, styles: {} }]));
        blocks.push(...convert(node.children, context));
        break;
      default:
        break;
    }
  }
  return blocks;
}

function collectDefinitions(node: Nodes, definitions: Map<string, Definition>): void {
  if (node.type === "definition") definitions.set(node.identifier, node);
  if ("children" in node) for (const child of node.children) collectDefinitions(child, definitions);
}

export function markdownToBlocks(markdown: string): DocumentBlock[] {
  const tree = fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  const definitions = new Map<string, Definition>();
  collectDefinitions(tree, definitions);
  return convert(tree.children, { definitions });
}
