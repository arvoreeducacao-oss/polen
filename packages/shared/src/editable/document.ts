import { z } from "zod";
import type { EditableKindSpec } from "../editable.ts";
import { brand } from "../brand.ts";
import { polenFileIdOf, polenFileIdPattern, polenFileUrl } from "../file-links.ts";

export const documentBlockTypes = [
  "paragraph",
  "heading",
  "quote",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
  "codeBlock",
  "table",
  "divider",
  "image",
] as const;
export type DocumentBlockType = (typeof documentBlockTypes)[number];

export const listBlockTypes: ReadonlySet<DocumentBlockType> = new Set([
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
]);

export const maxDocumentBlocks = 20_000;
export const maxDocumentDepth = 16;

const safeLinkProtocols = new Set(["http:", "https:", "mailto:"]);

export function isSafeDocumentLink(href: string): boolean {
  try {
    return safeLinkProtocols.has(new URL(href).protocol);
  } catch {
    return false;
  }
}

const DocumentStyles = z.record(z.string().max(40), z.union([z.boolean(), z.string().max(64)]));

export const DocumentText = z.looseObject({
  type: z.literal("text"),
  text: z.string().max(200_000),
  styles: DocumentStyles.optional(),
});
export type DocumentText = z.infer<typeof DocumentText>;

export const DocumentLink = z.looseObject({
  type: z.literal("link"),
  href: z.string().max(2048).refine(isSafeDocumentLink, "Links can only use http, https or mailto."),
  content: z.array(DocumentText).max(1000),
});
export type DocumentLink = z.infer<typeof DocumentLink>;

export const maxDocumentMentionName = 200;

export const DocumentMention = z.looseObject({
  type: z.literal("mention"),
  props: z.looseObject({
    personId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    name: z.string().trim().min(1).max(maxDocumentMentionName),
  }),
});
export type DocumentMention = z.infer<typeof DocumentMention>;

export const DocumentInline = z.discriminatedUnion("type", [DocumentText, DocumentLink, DocumentMention]);
export type DocumentInline = z.infer<typeof DocumentInline>;

const DocumentPropValue = z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]);
const DocumentProps = z.record(z.string().max(40), DocumentPropValue);
export type DocumentProps = z.infer<typeof DocumentProps>;

const DocumentTableCell = z.looseObject({
  type: z.literal("tableCell"),
  props: DocumentProps.optional(),
  content: z.array(DocumentInline).max(1000),
});
export type DocumentTableCell = z.infer<typeof DocumentTableCell>;

export const documentOptionColors = ["gray", "honey", "water", "sky", "lilac", "coral", "rose", "ruby"] as const;
export type DocumentOptionColor = (typeof documentOptionColors)[number];
export const maxColumnOptions = 50;
export const maxColumnOptionLabel = 100;

export const DocumentColumnOption = z.object({
  id: z.string().regex(/^[a-z0-9]{4,24}$/),
  label: z.string().trim().min(1).max(maxColumnOptionLabel),
  color: z.enum(documentOptionColors),
});
export type DocumentColumnOption = z.infer<typeof DocumentColumnOption>;

export const DocumentColumn = z.looseObject({
  type: z.string().max(20),
  options: z.array(DocumentColumnOption).max(maxColumnOptions).optional(),
  next: z.number().int().min(1).max(1_000_000_000).optional(),
});
export type DocumentColumn = z.infer<typeof DocumentColumn>;

export const DocumentTable = z.looseObject({
  type: z.literal("tableContent"),
  columns: z.array(DocumentColumn).max(100).optional(),
  columnWidths: z.array(z.number().nullable()).max(100).optional(),
  headerRows: z.number().int().min(0).max(100).optional(),
  headerCols: z.number().int().min(0).max(100).optional(),
  rowIds: z
    .array(z.string().regex(/^[a-z0-9]{6,24}$/))
    .max(2000)
    .optional(),
  rows: z
    .array(z.looseObject({ cells: z.array(z.union([DocumentTableCell, z.array(DocumentInline).max(1000)])).max(100) }))
    .max(2000),
});
export type DocumentTable = z.infer<typeof DocumentTable>;

export type DocumentBlock = {
  id: string;
  type: DocumentBlockType;
  props?: DocumentProps;
  content?: DocumentInline[] | DocumentTable;
  children?: DocumentBlock[];
};

function imageSourceAllowed(block: { type: string; props?: DocumentProps | undefined }): boolean {
  if (block.type !== "image") return true;
  const url = block.props?.url;
  return url === undefined || url === "" || polenFileIdOf(url) !== null;
}

export const DocumentBlock: z.ZodType<DocumentBlock> = z.lazy(() =>
  z
    .looseObject({
      id: z.string().min(1).max(64),
      type: z.enum(documentBlockTypes),
      props: DocumentProps.optional(),
      content: z.union([z.array(DocumentInline).max(5000), DocumentTable]).optional(),
      children: z.array(DocumentBlock).max(maxDocumentBlocks).optional(),
    })
    .refine(imageSourceAllowed, {
      message: `An image can only show a file ${brand.name} stores.`,
      path: ["props", "url"],
    }),
);

function blockTreeFits(value: unknown): boolean {
  if (!value || typeof value !== "object") return true;
  const blocks = (value as { blocks?: unknown }).blocks;
  if (!Array.isArray(blocks)) return true;
  const pending: { list: unknown[]; depth: number }[] = [{ list: blocks, depth: 1 }];
  let count = 0;
  for (let next = pending.pop(); next; next = pending.pop()) {
    if (next.depth > maxDocumentDepth) return false;
    for (const block of next.list) {
      count += 1;
      if (count > maxDocumentBlocks) return false;
      const children = block && typeof block === "object" ? (block as { children?: unknown }).children : undefined;
      if (Array.isArray(children) && children.length > 0) pending.push({ list: children, depth: next.depth + 1 });
    }
  }
  return true;
}

export const documentWidths = ["normal", "wide"] as const;
export type DocumentWidth = (typeof documentWidths)[number];

const DocumentShape = z
  .object({
    schemaVersion: z.literal(1),
    blocks: z.array(DocumentBlock),
    layout: z
      .object({ width: z.enum(documentWidths) })
      .strict()
      .optional(),
  })
  .strict();
export type DocumentContent = z.infer<typeof DocumentShape>;

export function documentWidth(content: DocumentContent): DocumentWidth {
  return content.layout?.width ?? "normal";
}

export function withDocumentWidth(content: DocumentContent, width: DocumentWidth): DocumentContent {
  if (width === "wide") return { ...content, layout: { width } };
  return { schemaVersion: content.schemaVersion, blocks: content.blocks };
}

export const documentStyleNames: ReadonlySet<string> = new Set([
  "bold",
  "italic",
  "underline",
  "strike",
  "code",
  "textColor",
  "backgroundColor",
  "option",
  "date",
  "check",
  "imageFile",
]);

const blocksWithoutContent: ReadonlySet<DocumentBlockType> = new Set(["divider", "image"]);

function fitText(text: DocumentText): DocumentText {
  if (!text.styles) return text;
  if (text.styles.code) return { ...text, styles: { code: true } };
  const styles = Object.fromEntries(Object.entries(text.styles).filter(([name]) => documentStyleNames.has(name)));
  return { ...text, styles };
}

function fitInline(content: DocumentInline[]): DocumentInline[] {
  return content.map((inline) => {
    if (inline.type === "text") return fitText(inline);
    if (inline.type === "link") return { ...inline, content: inline.content.map(fitText) };
    return inline;
  });
}

function plainInline(text: string): DocumentInline[] {
  return text ? [{ type: "text", text, styles: {} }] : [];
}

function tableText(table: DocumentTable): string {
  return table.rows
    .map((row) => row.cells.map((cell) => documentInlineText(documentCellContent(cell))).join(" | "))
    .filter(Boolean)
    .join("\n");
}

function fitTable(table: DocumentTable): DocumentTable | null {
  const kept = table.rows
    .map((row, index) => ({ row, id: table.rowIds?.[index] }))
    .filter(({ row }) => row.cells.length > 0);
  if (kept.length === 0) return null;
  const rows = kept.map(({ row }) => ({
    ...row,
    cells: row.cells.map((cell) =>
      Array.isArray(cell) ? fitInline(cell) : { ...cell, content: fitInline(cell.content) },
    ),
  }));
  const { rowIds: _rowIds, ...rest } = table;
  const rowIds = kept.map(({ id }) => id);
  return table.rowIds && rowIds.every((id) => id !== undefined)
    ? { ...rest, rows, rowIds: rowIds as string[] }
    : { ...rest, rows };
}

function fitBlock(block: DocumentBlock): DocumentBlock {
  const children = block.children ? fitDocumentBlocks(block.children) : undefined;
  const base = children ? { ...block, children } : block;
  const { content } = base;
  if (blocksWithoutContent.has(base.type)) {
    const { content: _content, ...rest } = base;
    return rest;
  }
  if (base.type === "table") {
    const table = fitTable(
      isDocumentTable(content) ? content : { type: "tableContent", rows: [{ cells: [content ?? []] }] },
    );
    if (table) return { ...base, content: table };
    return { id: base.id, type: "paragraph", content: [], ...(children ? { children } : {}) };
  }
  if (isDocumentTable(content)) return { ...base, content: plainInline(tableText(content)) };
  if (!content) return base;
  if (base.type === "codeBlock" && content.some((inline) => inline.type !== "text")) {
    return { ...base, content: plainInline(documentInlineText(content)) };
  }
  return { ...base, content: fitInline(content) };
}

export function fitDocumentBlocks(blocks: DocumentBlock[]): DocumentBlock[] {
  return blocks.map(fitBlock);
}

export const DocumentContent = z
  .custom<unknown>(blockTreeFits, {
    message: `A document holds up to ${maxDocumentBlocks} blocks, nested up to ${maxDocumentDepth} levels.`,
  })
  .pipe(DocumentShape)
  .transform((content): DocumentContent => ({ ...content, blocks: fitDocumentBlocks(content.blocks) }));

export function isDocumentTable(content: DocumentBlock["content"]): content is DocumentTable {
  return !!content && !Array.isArray(content) && content.type === "tableContent";
}

export function documentCellContent(cell: DocumentTable["rows"][number]["cells"][number]): DocumentInline[] {
  return Array.isArray(cell) ? cell : cell.content;
}

export function documentInlineText(content: DocumentInline[]): string {
  return content
    .map((inline) => {
      if (inline.type === "link") return inline.content.map((text) => text.text).join("");
      if (inline.type === "mention") return `@${inline.props.name}`;
      return inline.text;
    })
    .join("");
}

function inlineMentionIds(content: DocumentInline[], into: Set<string>): void {
  for (const inline of content) if (inline.type === "mention") into.add(inline.props.personId);
}

export function documentMentionIds(content: DocumentContent): string[] {
  const ids = new Set<string>();
  walkDocument(content.blocks, (block) => {
    const inline = block.content;
    if (!inline) return;
    if (isDocumentTable(inline)) {
      for (const row of inline.rows) for (const cell of row.cells) inlineMentionIds(documentCellContent(cell), ids);
      return;
    }
    inlineMentionIds(inline, ids);
  });
  return [...ids];
}

export function documentBlockText(block: DocumentBlock): string {
  const { content } = block;
  if (block.type === "image") return typeof block.props?.caption === "string" ? block.props.caption : "";
  if (!content) return "";
  if (isDocumentTable(content)) {
    return content.rows
      .map((row) => row.cells.map((cell) => documentInlineText(documentCellContent(cell))).join("\t"))
      .join("\n");
  }
  return documentInlineText(content);
}

export function walkDocument(
  blocks: DocumentBlock[],
  visit: (block: DocumentBlock, depth: number) => void,
  depth = 0,
): void {
  for (const block of blocks) {
    visit(block, depth);
    if (block.children?.length) walkDocument(block.children, visit, depth + 1);
  }
}

export function documentPlainText(content: DocumentContent): string {
  const lines: string[] = [];
  walkDocument(content.blocks, (block) => {
    const text = documentBlockText(block).trim();
    if (text) lines.push(text);
  });
  return lines.join("\n");
}

export const imageStyleKey = "imageFile";

export function inlineImageId(inline: DocumentInline): string | null {
  if (inline.type !== "text") return null;
  const value = inline.styles?.[imageStyleKey];
  return typeof value === "string" && polenFileIdPattern.test(value) ? value : null;
}

function tableImageIds(table: DocumentTable): string[] {
  return table.rows.flatMap((row) =>
    row.cells.flatMap((cell) => documentCellContent(cell).flatMap((inline) => inlineImageId(inline) ?? [])),
  );
}

export function documentImageIds(content: DocumentContent): string[] {
  const ids: string[] = [];
  walkDocument(content.blocks, (block) => {
    const id = block.type === "image" ? polenFileIdOf(block.props?.url) : null;
    if (id) ids.push(id);
    if (isDocumentTable(block.content)) ids.push(...tableImageIds(block.content));
  });
  return ids;
}

function renameCellImages(table: DocumentTable, renamed: ReadonlyMap<string, string>): DocumentTable {
  const renameInline = (inline: DocumentInline): DocumentInline => {
    const id = inlineImageId(inline);
    const next = id ? renamed.get(id) : undefined;
    return next && inline.type === "text" ? { ...inline, styles: { ...inline.styles, [imageStyleKey]: next } } : inline;
  };
  return {
    ...table,
    rows: table.rows.map((row) => ({
      ...row,
      cells: row.cells.map((cell) =>
        Array.isArray(cell) ? cell.map(renameInline) : { ...cell, content: cell.content.map(renameInline) },
      ),
    })),
  };
}

function renameBlockImages(blocks: DocumentBlock[], renamed: ReadonlyMap<string, string>): DocumentBlock[] {
  return blocks.map((block) => {
    const id = block.type === "image" ? polenFileIdOf(block.props?.url) : null;
    const withUrl =
      id && renamed.has(id) ? { ...block, props: { ...block.props, url: polenFileUrl(renamed.get(id) ?? id) } } : block;
    const next = isDocumentTable(withUrl.content)
      ? { ...withUrl, content: renameCellImages(withUrl.content, renamed) }
      : withUrl;
    return next.children?.length ? { ...next, children: renameBlockImages(next.children, renamed) } : next;
  });
}

export const documentSpec: EditableKindSpec<DocumentContent> = {
  kind: "document",
  content: DocumentContent,
  empty: () => ({ schemaVersion: 1, blocks: [] }),
  searchText: documentPlainText,
  changes: {
    unit: "block",
    entries: (content) => {
      const entries: [string, string][] = [];
      walkDocument(content.blocks, (block) =>
        entries.push([block.id, JSON.stringify([block.type, block.props ?? null, block.content ?? null])]),
      );
      return entries;
    },
  },
  files: {
    ids: documentImageIds,
    rename: (content, renamed) => ({ ...content, blocks: renameBlockImages(content.blocks, renamed) }),
  },
};
