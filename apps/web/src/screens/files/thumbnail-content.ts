import {
  documentBlockText,
  documentCellContent,
  documentInlineText,
  isDocumentTable,
  type DesignFrame,
  type Design,
  type DocumentBlock,
  type DocumentContent,
  type DocumentTable,
} from "@polen/shared";
import { elementBounds, isSticky, unionBounds, type Box, type BoardScene } from "@polen/shared/board";
import { cellAddress, columnLetters, usedRange, type Cell, type Workbook } from "@polen/shared/spreadsheet";

export type ThumbnailLineKind = "heading" | "text" | "item" | "quote" | "code";
export type ThumbnailLine = { kind: ThumbnailLineKind; text: string };

export const thumbnailLineLimit = 12;
export const thumbnailLineLength = 160;
export const codeThumbnailLineLimit = 16;
export const codeThumbnailLineLength = 120;

function clip(text: string, limit: number): string {
  return text.length > limit ? text.slice(0, limit) : text;
}

function flatten(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function sameText(left: string, right: string): boolean {
  return flatten(left).toLowerCase() === flatten(right).toLowerCase();
}

function withoutTitle(lines: ThumbnailLine[], title: string): ThumbnailLine[] {
  const first = lines[0];
  if (first && first.kind === "heading" && sameText(first.text, title)) return lines.slice(1);
  return lines;
}

function blockKind(block: DocumentBlock): ThumbnailLineKind {
  if (block.type === "heading") return "heading";
  if (block.type === "quote") return "quote";
  if (block.type === "codeBlock") return "code";
  if (
    block.type === "bulletListItem" ||
    block.type === "numberedListItem" ||
    block.type === "checkListItem" ||
    block.type === "toggleListItem"
  ) {
    return "item";
  }
  return "text";
}

function joinCells(cells: string[]): string {
  return cells.filter(Boolean).join(" · ");
}

function tableLines(table: DocumentTable): string[] {
  return table.rows.map((row) =>
    joinCells(row.cells.map((cell) => flatten(documentInlineText(documentCellContent(cell))))),
  );
}

function blockLines(block: DocumentBlock): ThumbnailLine[] {
  if (block.type === "divider" || block.type === "image") return [];
  const kind = blockKind(block);
  if (isDocumentTable(block.content)) {
    return tableLines(block.content)
      .filter(Boolean)
      .map((text) => ({ kind: "text", text }));
  }
  const text = documentBlockText(block);
  if (kind === "code") {
    return text
      .split("\n")
      .map((line) => line.replace(/\t/g, "  ").trimEnd())
      .filter((line) => line.trim() !== "")
      .map((line) => ({ kind, text: line }));
  }
  const flat = flatten(text);
  return flat ? [{ kind, text: flat }] : [];
}

export function documentThumbnailLines(content: DocumentContent, title: string): ThumbnailLine[] {
  const lines: ThumbnailLine[] = [];
  const wanted = thumbnailLineLimit + 1;
  const visit = (blocks: DocumentBlock[]) => {
    for (const block of blocks) {
      if (lines.length >= wanted) return;
      lines.push(...blockLines(block));
      if (block.children?.length) visit(block.children);
    }
  };
  visit(content.blocks);
  return withoutTitle(lines, title)
    .slice(0, thumbnailLineLimit)
    .map((line) => ({ ...line, text: clip(line.text, thumbnailLineLength) }));
}

const entities: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
};

const escapedBase = 0xe000;

function hideEscapes(text: string): string {
  return text.replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, (_, character: string) =>
    String.fromCharCode(escapedBase + character.charCodeAt(0)),
  );
}

function showEscapes(text: string): string {
  return text.replace(/[\ue000-\ue0ff]/g, (character) => String.fromCharCode(character.charCodeAt(0) - escapedBase));
}

export function markdownInlineText(text: string): string {
  return flatten(
    showEscapes(
      hideEscapes(text)
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
        .replace(/<(https?:[^>\s]+)>/g, "$1")
        .replace(/<\/?[a-zA-Z][^>]*>/g, "")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/(\*\*|__|~~)(\S(?:.*?\S)?)\1/g, "$2")
        .replace(/(^|[^\w*])\*(\S(?:[^*]*\S)?)\*(?![\w*])/g, "$1$2")
        .replace(/(^|[^\w])_(\S(?:[^_]*\S)?)_(?!\w)/g, "$1$2")
        .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (entity) => entities[entity] ?? entity),
    ),
  );
}

const fencePattern = /^\s{0,3}(`{3,}|~{3,})/;
const headingPattern = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const quotePattern = /^\s{0,3}>\s?(.*)$/;
const itemPattern = /^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;
const rulePattern = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const tableRulePattern = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const tableRowPattern = /^\s*\|(.*)\|\s*$/;
const setextPattern = /^\s{0,3}(=+|-+)\s*$/;

function frontMatterEnd(lines: string[]): number {
  if (lines[0]?.trim() !== "---") return 0;
  const end = lines.findIndex((line, index) => index > 0 && (line.trim() === "---" || line.trim() === "..."));
  return end > 0 ? end + 1 : 0;
}

export function markdownThumbnailLines(markdown: string, title: string): ThumbnailLine[] {
  const raw = markdown.replace(/\r\n?/g, "\n").split("\n");
  const lines: ThumbnailLine[] = [];
  const wanted = thumbnailLineLimit + 1;
  let fence: string | null = null;
  let previousBlank = true;
  for (let index = frontMatterEnd(raw); index < raw.length && lines.length < wanted; index += 1) {
    const line = raw[index] ?? "";
    const fenceMatch = fencePattern.exec(line);
    if (fence !== null) {
      if (fenceMatch && fenceMatch[1]?.startsWith(fence)) fence = null;
      else if (line.trim() !== "") lines.push({ kind: "code", text: line.replace(/\t/g, "  ").trimEnd() });
      previousBlank = false;
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1] ?? "```";
      previousBlank = false;
      continue;
    }
    if (line.trim() === "" || /^\s*<!--.*-->\s*$/.test(line)) {
      previousBlank = true;
      continue;
    }
    const last = lines[lines.length - 1];
    if (!previousBlank && last?.kind === "text" && setextPattern.test(line)) {
      last.kind = "heading";
      previousBlank = false;
      continue;
    }
    previousBlank = false;
    if (rulePattern.test(line) || tableRulePattern.test(line)) continue;
    const heading = headingPattern.exec(line);
    const quote = heading ? null : quotePattern.exec(line);
    const item = heading || quote ? null : itemPattern.exec(line);
    const row = heading || quote || item ? null : tableRowPattern.exec(line);
    let kind: ThumbnailLineKind = "text";
    let clean: string;
    if (heading) [kind, clean] = ["heading", markdownInlineText(heading[1] ?? "")];
    else if (quote) [kind, clean] = ["quote", markdownInlineText(quote[1] ?? "")];
    else if (item) [kind, clean] = ["item", markdownInlineText(item[1] ?? "")];
    else if (row) clean = joinCells((row[1] ?? "").split("|").map(markdownInlineText));
    else clean = markdownInlineText(line);
    if (clean) lines.push({ kind, text: clean });
  }
  return withoutTitle(lines, title)
    .slice(0, thumbnailLineLimit)
    .map((line) => ({ ...line, text: clip(line.text, thumbnailLineLength) }));
}

export function codeThumbnailLines(code: string): string[] {
  const lines = code.replace(/\r\n?/g, "\n").split("\n");
  const start = lines.findIndex((line) => line.trim() !== "");
  if (start < 0) return [];
  return lines
    .slice(start, start + codeThumbnailLineLimit)
    .map((line) => clip(line.replace(/\t/g, "  ").trimEnd(), codeThumbnailLineLength));
}

export type SheetThumbnailCell = { text: string; numeric: boolean; bold: boolean };
export type SheetThumbnail = { widths: number[]; rows: SheetThumbnailCell[][] };

export const sheetThumbnailRows = 9;
export const sheetThumbnailColumns = 5;
const defaultColumnWidth = 88;
const sheetCellTextLength = 60;

function cellText(cell: Cell | undefined, formatNumber: (value: number) => string): SheetThumbnailCell {
  const value = cell?.value;
  const bold = cell?.style?.bold === true;
  if (value === undefined || value === "") return { text: "", numeric: false, bold };
  if (typeof value === "number") return { text: formatNumber(value), numeric: true, bold };
  if (typeof value === "boolean") return { text: value ? "TRUE" : "FALSE", numeric: false, bold };
  return { text: clip(flatten(value), sheetCellTextLength), numeric: false, bold };
}

function visibleIndexes(start: number, count: number, hidden: (index: number) => boolean): number[] {
  const indexes: number[] = [];
  for (let index = start; indexes.length < count && index < start + count * 4; index += 1) {
    if (!hidden(index)) indexes.push(index);
  }
  return indexes;
}

export function sheetThumbnail(
  workbook: Workbook,
  formatNumber: (value: number) => string = String,
): SheetThumbnail | null {
  const sheet = workbook.sheets[0];
  if (!sheet) return null;
  const range = usedRange(sheet);
  if (!range) return null;
  const columns = visibleIndexes(
    range.start.column,
    sheetThumbnailColumns,
    (column) => sheet.columns?.[columnLetters(column)]?.hidden === true,
  );
  const rows = visibleIndexes(
    range.start.row,
    sheetThumbnailRows,
    (row) => sheet.rows?.[String(row + 1)]?.hidden === true,
  );
  return {
    widths: columns.map((column) => sheet.columns?.[columnLetters(column)]?.width ?? defaultColumnWidth),
    rows: rows.map((row) => columns.map((column) => cellText(sheet.cells[cellAddress({ row, column })], formatNumber))),
  };
}

const sheetMinimumColumnWidth = 40;

export function sheetColumnsThatFit(columns: number, width: number): number {
  if (width <= 0) return columns;
  return Math.max(Math.min(2, columns), Math.min(columns, Math.floor(width / sheetMinimumColumnWidth)));
}

export type BoardThumbnailShape = {
  type: "rectangle" | "ellipse" | "diamond" | "frame" | "image";
  id: string;
  box: Box;
  fill: string;
  stroke: string;
  rounded: boolean;
  sticky: boolean;
  dashed: boolean;
  opacity: number;
  angle: number;
};

export type BoardThumbnailPath = {
  type: "path";
  id: string;
  points: [number, number][];
  stroke: string;
  dashed: boolean;
  opacity: number;
};

export type BoardThumbnailText = {
  type: "text";
  id: string;
  box: Box;
  lines: string[];
  fontSize: number;
  lineHeight: number;
  color: string;
  align: "left" | "center" | "right";
  opacity: number;
  angle: number;
};

export type BoardThumbnailMark = BoardThumbnailShape | BoardThumbnailPath | BoardThumbnailText;
export type BoardThumbnail = { box: Box; background: string; marks: BoardThumbnailMark[] };

export const boardThumbnailMarkLimit = 400;
const boardPathPointLimit = 64;
const boardTextLineLimit = 8;
const boardTextLength = 80;
const boardFrameStroke = "#adb5bd";
const boardImageFill = "#dee2e6";
const boardDefaultBackground = "#ffffff";

function paint(color: string): string {
  return color.trim().toLowerCase() === "transparent" ? "none" : color;
}

function sampled(points: readonly (readonly [number, number])[]): (readonly [number, number])[] {
  if (points.length <= boardPathPointLimit) return [...points];
  const step = (points.length - 1) / (boardPathPointLimit - 1);
  return Array.from({ length: boardPathPointLimit }, (_, index) => points[Math.round(index * step)] ?? [0, 0]);
}

export function boardThumbnail(scene: BoardScene): BoardThumbnail | null {
  const elements = scene.elements.filter((element) => !element.isDeleted).slice(0, boardThumbnailMarkLimit);
  const marks: BoardThumbnailMark[] = [];
  const boxes: Box[] = [];
  for (const element of elements) {
    const box = elementBounds(element);
    const opacity = element.opacity / 100;
    if (element.type === "arrow" || element.type === "line" || element.type === "freedraw") {
      if (element.points.length < 2) continue;
      marks.push({
        type: "path",
        id: element.id,
        points: sampled(element.points).map(([x, y]) => [element.x + x, element.y + y]),
        stroke: paint(element.strokeColor),
        dashed: element.strokeStyle !== "solid",
        opacity,
      });
    } else if (element.type === "text") {
      const lines = element.text
        .split("\n")
        .slice(0, boardTextLineLimit)
        .map((line) => clip(line, boardTextLength));
      if (!lines.some((line) => line.trim() !== "")) continue;
      marks.push({
        type: "text",
        id: element.id,
        box,
        lines,
        fontSize: element.fontSize,
        lineHeight: element.lineHeight,
        color: paint(element.strokeColor),
        align: element.textAlign,
        opacity,
        angle: element.angle,
      });
    } else {
      const frame = element.type === "frame";
      const image = element.type === "image";
      marks.push({
        type: element.type,
        id: element.id,
        box,
        fill: image ? boardImageFill : frame ? "none" : paint(element.backgroundColor),
        stroke: image ? "none" : frame ? boardFrameStroke : isSticky(element) ? "none" : paint(element.strokeColor),
        rounded: element.roundness !== null || frame,
        sticky: isSticky(element),
        dashed: element.strokeStyle !== "solid",
        opacity,
        angle: element.angle,
      });
    }
    boxes.push(box);
  }
  const bounds = unionBounds(boxes);
  if (!bounds || marks.length === 0) return null;
  const margin = Math.max(bounds.width, bounds.height) * 0.06 + 8;
  return {
    box: {
      x: bounds.x - margin,
      y: bounds.y - margin,
      width: bounds.width + margin * 2,
      height: bounds.height + margin * 2,
    },
    background: scene.appState.viewBackgroundColor ?? boardDefaultBackground,
    marks,
  };
}

export function designThumbnailFrame(design: Design): DesignFrame | null {
  return design.frames.find((frame) => frame.id === design.start) ?? design.frames[0] ?? null;
}

const wideFrameWidth = 1000;
const wideFrameRatio = 0.625;
const narrowFrameRatio = 2.2;

export function designThumbnailSize(frame: Pick<DesignFrame, "width" | "height">): { width: number; height: number } {
  const ratio = frame.width >= wideFrameWidth ? wideFrameRatio : narrowFrameRatio;
  return { width: frame.width, height: Math.min(frame.height, Math.round(frame.width * ratio)) };
}
