import * as Y from "yjs";
import {
  DocumentColumn,
  documentBlockTypes,
  documentCellContent,
  isSafeDocumentLink,
  type DocumentBlock,
  type DocumentBlockType,
  type DocumentInline,
  type DocumentProps,
  type DocumentTable,
  type DocumentText,
  type DocumentContent,
  type DocumentWidth,
  withDocumentWidth,
} from "./document.ts";
import { columnHeader, hasTypedColumns, rowIdAt, rowIdShape } from "./document-table.ts";

export const documentRoomFragmentName = "document";
export const documentRoomPageName = "page";

export function documentRoomWidth(doc: Y.Doc): DocumentWidth | null {
  const width: unknown = doc.getMap(documentRoomPageName).get("width");
  return width === "wide" || width === "normal" ? width : null;
}

export function documentContentOfRoom(doc: Y.Doc): DocumentContent {
  return withDocumentWidth({ schemaVersion: 1, blocks: documentBlocksOfRoom(doc) }, documentRoomWidth(doc) ?? "normal");
}

export function setDocumentRoomWidth(doc: Y.Doc, width: DocumentWidth): void {
  const page = doc.getMap(documentRoomPageName);
  if (page.get("width") !== width) page.set("width", width);
}

const blockTypes: ReadonlySet<string> = new Set(documentBlockTypes);
const tablePropsKeptOut = new Set(["columns", "rows"]);
const cellPropKeys = ["colspan", "rowspan", "backgroundColor", "textColor", "textAlignment"] as const;

type TableCell = Extract<DocumentTable["rows"][number]["cells"][number], { type: "tableCell" }>;
type Styles = NonNullable<DocumentText["styles"]>;
type Mark = { stringValue?: unknown; href?: unknown } | null | undefined;

function elementsOf(node: Y.XmlElement | Y.XmlFragment): Y.XmlElement[] {
  return node.toArray().filter((child): child is Y.XmlElement => child instanceof Y.XmlElement);
}

function propsOf(element: Y.XmlElement, kept: (key: string) => boolean = () => true): DocumentProps {
  const props: DocumentProps = {};
  for (const [key, value] of Object.entries(element.getAttributes())) {
    if (!kept(key)) continue;
    if (value === null || ["string", "number", "boolean"].includes(typeof value)) {
      props[key] = value as DocumentProps[string];
    }
  }
  return props;
}

function stylesOf(attributes: Record<string, Mark> | undefined): { styles: Styles; href: string | null } {
  const styles: Styles = {};
  let href: string | null = null;
  for (const [name, mark] of Object.entries(attributes ?? {})) {
    if (name === "link") {
      href = typeof mark?.href === "string" && isSafeDocumentLink(mark.href) ? mark.href : null;
      continue;
    }
    styles[name] = typeof mark?.stringValue === "string" ? mark.stringValue : true;
  }
  return { styles, href };
}

function sameStyles(left: Styles | undefined, right: Styles): boolean {
  return JSON.stringify(left ?? {}) === JSON.stringify(right);
}

class InlineReader {
  readonly content: DocumentInline[] = [];
  private open: DocumentInline | null = null;

  text(value: string, styles: Styles, href: string | null): void {
    const open = this.open;
    if (open?.type === "link" && href !== null && open.href === href) {
      const last = open.content.at(-1);
      if (last && sameStyles(last.styles, styles)) last.text += value;
      else open.content.push({ type: "text", text: value, styles });
      return;
    }
    if (open?.type === "text" && href === null && sameStyles(open.styles, styles)) {
      open.text += value;
      return;
    }
    this.flush();
    this.open =
      href === null
        ? { type: "text", text: value, styles }
        : { type: "link", href, content: [{ type: "text", text: value, styles }] };
  }

  lineBreak(): void {
    const open = this.open;
    if (open?.type === "text") open.text += "\n";
    else if (open?.type === "link") {
      const last = open.content.at(-1);
      if (last) last.text += "\n";
    } else this.open = { type: "text", text: "\n", styles: {} };
  }

  node(element: Y.XmlElement): void {
    this.flush();
    this.content.push({ type: element.nodeName, props: propsOf(element) } as DocumentInline);
  }

  flush(): void {
    if (this.open) this.content.push(this.open);
    this.open = null;
  }
}

function inlineOf(node: Y.XmlElement): DocumentInline[] {
  const reader = new InlineReader();
  for (const child of node.toArray()) {
    if (child instanceof Y.XmlText) {
      for (const piece of child.toDelta() as { insert: unknown; attributes?: Record<string, Mark> }[]) {
        if (typeof piece.insert !== "string") continue;
        const { styles, href } = stylesOf(piece.attributes);
        reader.text(piece.insert, styles, href);
      }
    } else if (child instanceof Y.XmlElement) {
      if (child.nodeName === "hardBreak") reader.lineBreak();
      else reader.node(child);
    }
  }
  reader.flush();
  return reader.content;
}

function cellInlineOf(cell: Y.XmlElement): DocumentInline[] {
  return elementsOf(cell)
    .map(inlineOf)
    .reduce<DocumentInline[]>((joined, next) => {
      const last = joined.at(-1);
      const first = next[0];
      if (last?.type === "text" && first?.type === "text" && sameStyles(last.styles, first.styles ?? {})) {
        last.text += `\n${first.text}`;
        joined.push(...next.slice(1));
      } else joined.push(...next);
      return joined;
    }, []);
}

function columnOf(value: unknown): DocumentColumn | null {
  if (typeof value !== "string" || !value) return null;
  try {
    const parsed = DocumentColumn.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function tableOf(node: Y.XmlElement): DocumentTable {
  const rows = elementsOf(node);
  const header: boolean[][] = [];
  const columnWidths: (number | null)[] = [];
  const table: DocumentTable = { type: "tableContent", columnWidths, rows: [] };
  rows.forEach((row, rowIndex) => {
    const cells = elementsOf(row);
    if (rowIndex === 0) {
      for (const cell of cells) {
        const width = cell.getAttribute("colwidth") as unknown;
        const span = Number(cell.getAttribute("colspan") ?? 1) || 1;
        columnWidths.push(...(Array.isArray(width) ? (width as (number | null)[]) : Array(span).fill(null)));
      }
    }
    header[rowIndex] = cells.map((cell) => cell.nodeName === "tableHeader");
    table.rows.push({
      cells: cells.map((cell): TableCell => {
        const props = propsOf(cell);
        return {
          type: "tableCell",
          content: cellInlineOf(cell),
          props: Object.fromEntries(cellPropKeys.map((key) => [key, props[key]])) as DocumentProps,
        };
      }),
    });
  });
  for (const flags of header) if (flags.every(Boolean)) table.headerRows = (table.headerRows ?? 0) + 1;
  for (let column = 0; column < (header[0]?.length ?? 0); column += 1) {
    if (header.every((flags) => flags[column])) table.headerCols = (table.headerCols ?? 0) + 1;
  }
  const head = rows[0] ? elementsOf(rows[0]) : [];
  const columns = head.map((cell) => columnOf(cell.getAttribute("column")));
  if (columns.some(Boolean)) {
    table.columns = columns.map((column, index) => ({
      ...(column ?? { type: "text" }),
      header: columnHeader(table, index),
    }));
  }
  const rowIds = rows.map((row) => row.getAttribute("rowId") as unknown);
  if (
    rowIds.every((id): id is string => typeof id === "string" && rowIdShape.test(id)) &&
    new Set(rowIds).size === rowIds.length
  ) {
    table.rowIds = rowIds;
  }
  if (!table.columns || !hasTypedColumns(table)) delete table.columns;
  return table;
}

function blockOf(container: Y.XmlElement): DocumentBlock | null {
  const [content, group] = elementsOf(container);
  const id = container.getAttribute("id");
  if (!content || typeof id !== "string" || !blockTypes.has(content.nodeName)) return null;
  const type = content.nodeName as DocumentBlockType;
  const children = group?.nodeName === "blockGroup" ? blocksOfGroup(group) : [];
  if (type === "table") {
    return {
      id,
      type,
      props: propsOf(content, (key) => !tablePropsKeptOut.has(key)),
      content: tableOf(content),
      children,
    };
  }
  const block: DocumentBlock = { id, type, props: propsOf(content), children };
  if (type !== "divider" && type !== "image") block.content = inlineOf(content);
  return block;
}

function blocksOfGroup(group: Y.XmlElement): DocumentBlock[] {
  return elementsOf(group).flatMap((container) => {
    const block = container.nodeName === "blockContainer" ? blockOf(container) : null;
    return block ? [block] : [];
  });
}

export function documentBlocksOfRoom(doc: Y.Doc): DocumentBlock[] {
  const fragment = doc.getXmlFragment(documentRoomFragmentName);
  const [group] = elementsOf(fragment);
  return group?.nodeName === "blockGroup" ? blocksOfGroup(group) : [];
}

const colorProps = { backgroundColor: "default", textColor: "default" } as const;
const textProps = { ...colorProps, textAlignment: "left" } as const;
const blockPropDefaults: Record<DocumentBlockType, DocumentProps> = {
  paragraph: textProps,
  heading: { ...textProps, level: 1, isToggleable: false },
  quote: colorProps,
  bulletListItem: textProps,
  numberedListItem: textProps,
  checkListItem: { ...textProps, checked: false },
  toggleListItem: textProps,
  codeBlock: { language: "text" },
  table: { textColor: "default" },
  divider: {},
  image: { textAlignment: "left", backgroundColor: "default", name: "", url: "", caption: "", showPreview: true },
};
const cellPropDefaults: DocumentProps = { ...textProps, colspan: 1, rowspan: 1 };

type TextInsert = { text: string; attributes: Record<string, object> };

function markAttributes(styles: Styles | undefined, href: string | null): Record<string, object> {
  const attributes: Record<string, object> = {};
  for (const [name, value] of Object.entries(styles ?? {})) {
    if (typeof value === "string") attributes[name] = { stringValue: value };
    else if (value === true) attributes[name] = {};
  }
  if (href !== null && isSafeDocumentLink(href)) attributes.link = { href };
  return attributes;
}

function fillInline(target: Y.XmlElement, content: readonly DocumentInline[], lineBreaks: boolean): void {
  const nodes: (Y.XmlText | Y.XmlElement)[] = [];
  let pending: TextInsert[] = [];
  const flushText = () => {
    if (pending.length === 0) return;
    const text = new Y.XmlText();
    let at = 0;
    for (const piece of pending) {
      text.insert(at, piece.text, piece.attributes);
      at += piece.text.length;
    }
    nodes.push(text);
    pending = [];
  };
  const addText = (value: string, attributes: Record<string, object>) => {
    if (!lineBreaks) {
      if (value) pending.push({ text: value, attributes });
      return;
    }
    value.split("\n").forEach((line, index) => {
      if (index > 0) {
        flushText();
        nodes.push(new Y.XmlElement("hardBreak"));
      }
      if (line) pending.push({ text: line, attributes });
    });
  };
  for (const inline of content) {
    if (inline.type === "text") addText(inline.text, markAttributes(inline.styles, null));
    else if (inline.type === "link") {
      for (const part of inline.content) addText(part.text, markAttributes(part.styles, inline.href));
    } else {
      flushText();
      const element = new Y.XmlElement(inline.type);
      for (const [key, value] of Object.entries(inline.props ?? {})) {
        if (value !== undefined) element.setAttribute(key, value as string);
      }
      nodes.push(element);
    }
  }
  flushText();
  if (nodes.length > 0) target.insert(0, nodes);
}

function setProps(
  element: Y.XmlElement,
  props: DocumentProps | undefined,
  kept: (key: string) => boolean = () => true,
) {
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value !== undefined && kept(key)) element.setAttribute(key, value as string);
  }
}

function columnAttribute(column: DocumentColumn | undefined): string {
  if (!column) return "";
  const { header: _header, ...stored } = column;
  return JSON.stringify(stored);
}

function tableRowElements(table: DocumentTable): Y.XmlElement[] {
  const widths = table.columnWidths ?? [];
  const typed = Boolean(table.columns && hasTypedColumns(table));
  return table.rows.map((row, rowIndex) => {
    const rowElement = new Y.XmlElement("tableRow");
    const rowId = rowIdAt(table, rowIndex);
    if (rowId) rowElement.setAttribute("rowId", rowId);
    let column = 0;
    const cells = row.cells.map((cell) => {
      const props = Array.isArray(cell) ? {} : (cell.props ?? {});
      const span = Number(props.colspan ?? 1) || 1;
      const header = rowIndex < (table.headerRows ?? 0) || column < (table.headerCols ?? 0);
      const cellElement = new Y.XmlElement(header ? "tableHeader" : "tableCell");
      setProps(cellElement, { ...cellPropDefaults, ...props }, (key) =>
        (cellPropKeys as readonly string[]).includes(key),
      );
      cellElement.setAttribute("column", rowIndex === 0 && typed ? columnAttribute(table.columns?.[column]) : "");
      const spanned = Array.from({ length: span }, (_, offset) => widths[column + offset] ?? null);
      if (spanned.some((width) => width !== null)) {
        cellElement.setAttribute("colwidth", spanned.map((width) => width ?? undefined) as unknown as string);
      }
      const paragraph = new Y.XmlElement("tableParagraph");
      fillInline(paragraph, documentCellContent(cell), true);
      cellElement.insert(0, [paragraph]);
      column += span;
      return cellElement;
    });
    rowElement.insert(0, cells);
    return rowElement;
  });
}

function tableElement(block: DocumentBlock, table: DocumentTable): Y.XmlElement {
  const element = new Y.XmlElement("table");
  setProps(element, { ...blockPropDefaults.table, ...block.props }, (key) => !tablePropsKeptOut.has(key));
  element.setAttribute("columns", "");
  element.setAttribute("rows", "");
  element.insert(0, tableRowElements(table));
  return element;
}

function contentElement(block: DocumentBlock): Y.XmlElement {
  if (block.type === "table" && block.content && !Array.isArray(block.content)) {
    return tableElement(block, block.content);
  }
  const element = new Y.XmlElement(block.type);
  setProps(element, { ...blockPropDefaults[block.type], ...block.props });
  if (Array.isArray(block.content) && block.type !== "divider" && block.type !== "image") {
    fillInline(element, block.content, block.type !== "codeBlock");
  }
  return element;
}

export function documentRoomBlock(block: DocumentBlock): Y.XmlElement {
  const container = new Y.XmlElement("blockContainer");
  container.setAttribute("id", block.id);
  const parts = [contentElement(block)];
  if (block.children?.length) parts.push(documentRoomGroup(block.children));
  container.insert(0, parts);
  return container;
}

export function documentRoomGroup(blocks: readonly DocumentBlock[]): Y.XmlElement {
  const group = new Y.XmlElement("blockGroup");
  group.insert(0, blocks.map(documentRoomBlock));
  return group;
}

export function writeDocumentBlocksToRoom(doc: Y.Doc, blocks: readonly DocumentBlock[]): void {
  const fragment = doc.getXmlFragment(documentRoomFragmentName);
  doc.transact(() => {
    if (fragment.length > 0) fragment.delete(0, fragment.length);
    fragment.insert(0, [documentRoomGroup(blocks)]);
  });
}

export type DocumentRoomPatch = { blocks: number; cells: number };

function canonical(value: unknown): string {
  return JSON.stringify(value ?? null, (_key, inner: unknown) =>
    inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)))
      : inner,
  );
}

function containersOf(group: Y.XmlElement): Map<string, Y.XmlElement> {
  const found = new Map<string, Y.XmlElement>();
  for (const container of elementsOf(group)) {
    const id = container.getAttribute("id");
    if (container.nodeName === "blockContainer" && typeof id === "string") found.set(id, container);
  }
  return found;
}

function spansOf(row: DocumentTable["rows"][number]): number[] {
  return row.cells.map((cell) => (Array.isArray(cell) ? 1 : Number(cell.props?.colspan ?? 1) || 1));
}

function sameColumns(before: DocumentTable, after: DocumentTable): boolean {
  const columns = (table: DocumentTable) => ({
    headerRows: table.headerRows ?? 0,
    headerCols: table.headerCols ?? 0,
    columnWidths: table.columnWidths ?? [],
  });
  if (canonical(columns(before)) !== canonical(columns(after))) return false;
  const width = spansOf(after.rows[0] ?? { cells: [] }).length;
  return [...before.rows, ...after.rows].every((row) => {
    const spans = spansOf(row);
    return spans.length === width && spans.every((span) => span === 1);
  });
}

function patchCell(target: Y.XmlElement, cell: DocumentTable["rows"][number]["cells"][number]): void {
  const paragraph = new Y.XmlElement("tableParagraph");
  fillInline(paragraph, documentCellContent(cell), true);
  if (target.length > 0) target.delete(0, target.length);
  target.insert(0, [paragraph]);
  const props = Array.isArray(cell) ? {} : (cell.props ?? {});
  for (const key of cellPropKeys) {
    const value = props[key] ?? cellPropDefaults[key];
    if (value !== undefined && target.getAttribute(key) !== value) target.setAttribute(key, value as string);
  }
}

function patchRow(
  row: Y.XmlElement,
  before: DocumentTable["rows"][number] | undefined,
  after: DocumentTable["rows"][number],
  patch: DocumentRoomPatch,
): void {
  const cells = elementsOf(row);
  after.cells.forEach((cell, index) => {
    const target = cells[index];
    if (!target || canonical(before?.cells[index]) === canonical(cell)) return;
    patchCell(target, cell);
    patch.cells += 1;
  });
}

function patchRowsById(
  content: Y.XmlElement,
  written: Y.XmlElement[],
  before: DocumentTable,
  after: DocumentTable,
  patch: DocumentRoomPatch,
): void {
  const beforeIds = before.rowIds ?? [];
  const afterIds = after.rowIds ?? [];
  const kept = new Set(afterIds);
  for (let index = content.length - 1; index >= 0; index -= 1) {
    const row = content.get(index);
    const id = row instanceof Y.XmlElement ? row.getAttribute("rowId") : null;
    if (typeof id === "string" && beforeIds.includes(id) && !kept.has(id)) {
      content.delete(index, 1);
      patch.cells += before.rows[beforeIds.indexOf(id)]?.cells.length ?? 0;
    }
  }
  let previousId: string | null = null;
  afterIds.forEach((id, index) => {
    const rows = elementsOf(content);
    const existing = rows.find((row) => row.getAttribute("rowId") === id);
    const row = after.rows[index];
    if (!row) return;
    if (existing) patchRow(existing, before.rows[beforeIds.indexOf(id)], row, patch);
    else {
      const anchor = previousId ? rows.find((candidate) => candidate.getAttribute("rowId") === previousId) : null;
      const at = anchor ? content.toArray().indexOf(anchor) + 1 : 0;
      const fresh = written[index];
      if (fresh) {
        content.insert(at, [fresh]);
        patch.cells += row.cells.length;
      }
    }
    previousId = id;
  });
}

function keepsRowOrder(before: DocumentTable, after: DocumentTable): boolean {
  const afterIds = new Set(after.rowIds ?? []);
  const beforeIds = new Set(before.rowIds ?? []);
  const kept = (before.rowIds ?? []).filter((id) => afterIds.has(id));
  return canonical(kept) === canonical((after.rowIds ?? []).filter((id) => beforeIds.has(id)));
}

function patchTable(
  content: Y.XmlElement,
  before: DocumentTable,
  after: DocumentTable,
  patch: DocumentRoomPatch,
): boolean {
  const written = tableRowElements(after);
  const byIds = Boolean(before.rowIds && after.rowIds) && sameColumns(before, after) && keepsRowOrder(before, after);
  const sameRows =
    before.rows.length === after.rows.length &&
    canonical(before.rowIds ?? null) === canonical(after.rowIds ?? null) &&
    canonical(before.rows.map(spansOf)) === canonical(after.rows.map(spansOf)) &&
    canonical([before.headerRows, before.headerCols, before.columnWidths]) ===
      canonical([after.headerRows, after.headerCols, after.columnWidths]);
  if (byIds) patchRowsById(content, written, before, after, patch);
  else if (sameRows) {
    const rows = elementsOf(content);
    after.rows.forEach((row, index) => {
      const target = rows[index];
      if (target) patchRow(target, before.rows[index], row, patch);
    });
  } else return false;
  const head = elementsOf(content)[0];
  const typed = Boolean(after.columns && hasTypedColumns(after));
  let column = 0;
  for (const cell of head ? elementsOf(head) : []) {
    const value = typed ? columnAttribute(after.columns?.[column]) : "";
    if (cell.getAttribute("column") !== value) cell.setAttribute("column", value);
    column += Number(cell.getAttribute("colspan") ?? 1) || 1;
  }
  return true;
}

function patchContainer(
  container: Y.XmlElement,
  before: DocumentBlock,
  after: DocumentBlock,
  patch: DocumentRoomPatch,
) {
  const [content, group] = elementsOf(container);
  const { children: beforeChildren, ...beforeOwn } = before;
  const { children: afterChildren, ...afterOwn } = after;
  if (content && canonical(beforeOwn) !== canonical(afterOwn)) {
    const tablePatched =
      before.type === "table" &&
      after.type === "table" &&
      canonical(before.props) === canonical(after.props) &&
      before.content &&
      after.content &&
      !Array.isArray(before.content) &&
      !Array.isArray(after.content) &&
      patchTable(content, before.content, after.content, patch);
    if (!tablePatched) {
      container.delete(0, 1);
      container.insert(0, [contentElement(after)]);
      patch.blocks += 1;
    }
  }
  const nextChildren = afterChildren ?? [];
  if (canonical(beforeChildren ?? []) === canonical(nextChildren)) return;
  if (group?.nodeName === "blockGroup") {
    if (nextChildren.length === 0) {
      container.delete(1, 1);
      patch.blocks += (beforeChildren ?? []).length;
    } else patchGroup(group, beforeChildren ?? [], nextChildren, patch);
  } else if (nextChildren.length > 0) {
    container.insert(container.length, [documentRoomGroup(nextChildren)]);
    patch.blocks += nextChildren.length;
  }
}

function patchGroup(group: Y.XmlElement, before: DocumentBlock[], after: DocumentBlock[], patch: DocumentRoomPatch) {
  const kept = new Set(after.map((block) => block.id));
  const beforeById = new Map(before.map((block) => [block.id, block]));
  for (let index = group.length - 1; index >= 0; index -= 1) {
    const container = group.get(index);
    if (!(container instanceof Y.XmlElement)) continue;
    const id = container.getAttribute("id");
    if (typeof id === "string" && beforeById.has(id) && !kept.has(id)) {
      group.delete(index, 1);
      patch.blocks += 1;
    }
  }
  let previousId: string | null = null;
  for (const block of after) {
    const containers = containersOf(group);
    const existing = containers.get(block.id);
    const previous = beforeById.get(block.id);
    if (existing && previous) patchContainer(existing, previous, block, patch);
    else if (!existing) {
      const anchor = previousId ? containers.get(previousId) : null;
      const index = anchor ? group.toArray().indexOf(anchor) + 1 : 0;
      group.insert(index, [documentRoomBlock(block)]);
      patch.blocks += 1;
    }
    previousId = block.id;
  }
}

function asRoomReadsIt(blocks: readonly DocumentBlock[]): DocumentBlock[] {
  const scratch = new Y.Doc();
  writeDocumentBlocksToRoom(scratch, blocks);
  const read = documentBlocksOfRoom(scratch);
  scratch.destroy();
  return read;
}

export function patchDocumentRoom(doc: Y.Doc, after: readonly DocumentBlock[]): DocumentRoomPatch {
  const patch: DocumentRoomPatch = { blocks: 0, cells: 0 };
  const fragment = doc.getXmlFragment(documentRoomFragmentName);
  doc.transact(() => {
    const [group] = elementsOf(fragment);
    if (group?.nodeName !== "blockGroup") {
      writeDocumentBlocksToRoom(doc, after);
      patch.blocks = after.length;
      return;
    }
    patchGroup(group, blocksOfGroup(group), asRoomReadsIt(after), patch);
  });
  return patch;
}
