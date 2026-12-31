import {
  cellAddress,
  columnIndex,
  columnLetters,
  parseCell,
  parseRange,
  rangesOverlap,
  rangeAddress,
} from "./address.ts";
import {
  Workbook,
  maxCellTextLength,
  maxFormulaLength,
  maxSheetNameLength,
  maxWorkbookSheets,
  type BorderLine,
  type BorderLineStyle,
  type Cell,
  type CellBorders,
  type CellScalar,
  type CellStyle,
  type Sheet,
} from "./workbook.ts";

export type UniverColor = { rgb?: string | null };
export type UniverDecoration = { s?: number };
export type UniverBorder = { s?: number; cl?: UniverColor | null };
export type UniverBorders = {
  t?: UniverBorder | null;
  r?: UniverBorder | null;
  b?: UniverBorder | null;
  l?: UniverBorder | null;
};

export type UniverStyle = {
  bl?: number;
  it?: number;
  ul?: UniverDecoration | null;
  st?: UniverDecoration | null;
  cl?: UniverColor | null;
  bg?: UniverColor | null;
  ht?: number | null;
  tb?: number | null;
  n?: { pattern: string } | null;
  bd?: UniverBorders | null;
  [key: string]: unknown;
};

export type UniverCell = {
  v?: string | number | boolean | null;
  f?: string | null;
  si?: string | null;
  t?: number | null;
  s?: UniverStyle | string | null;
  p?: { body?: { dataStream?: string } } | null;
};

export type UniverRange = { startRow: number; endRow: number; startColumn: number; endColumn: number };

export type UniverSheet = {
  id?: string;
  name?: string;
  rowCount?: number;
  columnCount?: number;
  cellData?: Record<number, Record<number, UniverCell>>;
  mergeData?: UniverRange[];
  columnData?: Record<number, { w?: number; hd?: number }>;
  rowData?: Record<number, { h?: number; hd?: number; ia?: number }>;
  freeze?: { xSplit: number; ySplit: number; startRow: number; startColumn: number };
};

export type UniverWorkbook = {
  id: string;
  name: string;
  appVersion: string;
  locale: string;
  styles: Record<string, UniverStyle | null>;
  sheetOrder: string[];
  sheets: Record<string, UniverSheet>;
};

const cellType = { string: 1, number: 2, boolean: 3 } as const;
const alignmentCodes = { left: 1, center: 2, right: 3 } as const;
const wrapCode = 3;
const defaultRowHeight = 24;
const rowHeightCodes = { chosen: 0, fitted: 1 } as const;
const borderSides = [
  ["top", "t"],
  ["right", "r"],
  ["bottom", "b"],
  ["left", "l"],
] as const;
const borderCodes: Record<BorderLineStyle, number> = { thin: 1, dotted: 3, dashed: 4, double: 7, medium: 8, thick: 13 };
const borderNames: Record<number, BorderLineStyle> = {
  1: "thin",
  2: "thin",
  3: "dotted",
  4: "dashed",
  5: "dashed",
  6: "dashed",
  7: "double",
  8: "medium",
  9: "dashed",
  10: "dashed",
  11: "dashed",
  12: "dashed",
  13: "thick",
};

function bordersToUniver(borders: CellBorders): UniverBorders {
  const result: UniverBorders = {};
  for (const [side, key] of borderSides) {
    const line = borders[side];
    if (line) result[key] = { s: borderCodes[line.style], cl: { rgb: line.color } };
  }
  return result;
}

function styleToUniver(style: CellStyle): UniverStyle {
  return {
    ...(style.bold ? { bl: 1 } : {}),
    ...(style.italic ? { it: 1 } : {}),
    ...(style.underline ? { ul: { s: 1 } } : {}),
    ...(style.strikethrough ? { st: { s: 1 } } : {}),
    ...(style.color ? { cl: { rgb: style.color } } : {}),
    ...(style.fill ? { bg: { rgb: style.fill } } : {}),
    ...(style.align ? { ht: alignmentCodes[style.align] } : {}),
    ...(style.wrap ? { tb: wrapCode } : {}),
    ...(style.numberFormat ? { n: { pattern: style.numberFormat } } : {}),
    ...(style.borders && Object.keys(style.borders).length > 0 ? { bd: bordersToUniver(style.borders) } : {}),
  };
}

function scalarToUniver(value: CellScalar): Pick<UniverCell, "v" | "t"> {
  if (typeof value === "number") return { v: value, t: cellType.number };
  if (typeof value === "boolean") return { v: value, t: cellType.boolean };
  return { v: value, t: cellType.string };
}

export function cellToUniver(cell: Cell): UniverCell {
  return {
    ...(cell.value !== undefined ? scalarToUniver(cell.value) : {}),
    ...(cell.formula !== undefined ? { f: cell.formula } : {}),
    ...(cell.style ? { s: styleToUniver(cell.style) } : {}),
  };
}

function sheetToUniver(sheet: Sheet): UniverSheet {
  const cellData: Record<number, Record<number, UniverCell>> = {};
  let lastRow = 0;
  let lastColumn = 0;
  for (const [address, cell] of Object.entries(sheet.cells)) {
    const position = parseCell(address);
    if (!position) continue;
    cellData[position.row] ??= {};
    cellData[position.row]![position.column] = cellToUniver(cell);
    lastRow = Math.max(lastRow, position.row);
    lastColumn = Math.max(lastColumn, position.column);
  }
  const columnData: Record<number, { w?: number; hd?: number }> = {};
  for (const [letters, settings] of Object.entries(sheet.columns ?? {})) {
    const index = columnIndex(letters);
    if (index === null) continue;
    columnData[index] = { ...(settings.width ? { w: settings.width } : {}), ...(settings.hidden ? { hd: 1 } : {}) };
    lastColumn = Math.max(lastColumn, index);
  }
  const rowData: NonNullable<UniverSheet["rowData"]> = {};
  for (const [number, settings] of Object.entries(sheet.rows ?? {})) {
    const index = Number(number) - 1;
    rowData[index] = {
      ...(settings.height ? { h: settings.height, ia: rowHeightCodes.chosen } : {}),
      ...(settings.hidden ? { hd: 1 } : {}),
    };
    lastRow = Math.max(lastRow, index);
  }
  const mergeData = (sheet.merges ?? [])
    .map((text) => parseRange(text))
    .filter((range) => range !== null)
    .map((range) => ({
      startRow: range.start.row,
      endRow: range.end.row,
      startColumn: range.start.column,
      endColumn: range.end.column,
    }));
  const rows = sheet.frozen?.rows ?? 0;
  const columns = sheet.frozen?.columns ?? 0;
  return {
    id: sheet.id,
    name: sheet.name,
    rowCount: Math.max(1_000, lastRow + 101),
    columnCount: Math.max(26, lastColumn + 11),
    cellData,
    mergeData,
    columnData,
    rowData,
    freeze: { xSplit: columns, ySplit: rows, startRow: rows > 0 ? rows : -1, startColumn: columns > 0 ? columns : -1 },
  };
}

export function workbookToUniver(
  workbook: Workbook,
  options: { id: string; name: string; locale: string; appVersion: string },
): UniverWorkbook {
  const sheets: Record<string, UniverSheet> = {};
  for (const sheet of workbook.sheets) sheets[sheet.id] = sheetToUniver(sheet);
  return {
    id: options.id,
    name: options.name,
    appVersion: options.appVersion,
    locale: options.locale,
    styles: {},
    sheetOrder: workbook.sheets.map((sheet) => sheet.id),
    sheets,
  };
}

const alignmentNames: Record<number, CellStyle["align"]> = { 1: "left", 2: "center", 3: "right" };

function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9A-Fa-f]{6}$/.test(value);
}

function normalizeColor(color: UniverColor | null | undefined): string | undefined {
  const rgb = color?.rgb;
  if (isHexColor(rgb)) return rgb.toUpperCase();
  if (typeof rgb !== "string") return undefined;
  const short = /^#([0-9A-Fa-f])([0-9A-Fa-f])([0-9A-Fa-f])$/.exec(rgb);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase();
  const functional = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/.exec(rgb);
  if (!functional) return undefined;
  const hex = functional
    .slice(1, 4)
    .map((part) => Math.min(255, Number(part)).toString(16).padStart(2, "0"))
    .join("");
  return `#${hex}`.toUpperCase();
}

function bordersFromUniver(raw: UniverBorders | null | undefined): CellBorders | undefined {
  if (!raw) return undefined;
  const result: CellBorders = {};
  for (const [side, key] of borderSides) {
    const border = raw[key];
    const style = typeof border?.s === "number" ? borderNames[border.s] : undefined;
    if (!border || !style) continue;
    const line: BorderLine = { style, color: normalizeColor(border.cl) ?? "#000000" };
    result[side] = line;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function styleFromUniver(raw: UniverStyle | string | null | undefined, styles: UniverWorkbook["styles"]) {
  const style = typeof raw === "string" ? styles[raw] : raw;
  if (!style) return undefined;
  const pattern = style.n?.pattern;
  const align = typeof style.ht === "number" ? alignmentNames[style.ht] : undefined;
  const color = normalizeColor(style.cl);
  const fill = normalizeColor(style.bg);
  const borders = bordersFromUniver(style.bd);
  const result: CellStyle = {
    ...(style.bl === 1 ? { bold: true } : {}),
    ...(style.it === 1 ? { italic: true } : {}),
    ...(style.ul?.s === 1 ? { underline: true } : {}),
    ...(style.st?.s === 1 ? { strikethrough: true } : {}),
    ...(color ? { color } : {}),
    ...(fill ? { fill } : {}),
    ...(align ? { align } : {}),
    ...(style.tb === wrapCode ? { wrap: true } : {}),
    ...(typeof pattern === "string" && pattern.length > 0 && pattern.length <= 100 && pattern !== "General"
      ? { numberFormat: pattern }
      : {}),
    ...(borders ? { borders } : {}),
  };
  return Object.keys(result).length > 0 ? result : undefined;
}

function valueFromUniver(cell: UniverCell): CellScalar | undefined {
  const text = cell.p?.body?.dataStream;
  if ((cell.v === undefined || cell.v === null) && typeof text === "string") {
    const plain = text.replace(/\r?\n$/, "").replace(/\r$/, "");
    return plain.length > 0 ? plain.slice(0, maxCellTextLength) : undefined;
  }
  const value = cell.v;
  if (value === undefined || value === null) return undefined;
  if (cell.t === cellType.boolean) return value === true || value === 1 || value === "1" || value === "TRUE";
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "boolean") return value;
  if (cell.t === cellType.number && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return value.slice(0, maxCellTextLength);
}

export type FormulaResolver = (sheetId: string, row: number, column: number) => string | null;

export function cellFromUniver(
  cell: UniverCell,
  position: { sheetId: string; row: number; column: number },
  styles: UniverWorkbook["styles"],
  resolveFormula: FormulaResolver | undefined,
): Cell | null {
  const value = valueFromUniver(cell);
  let formula = typeof cell.f === "string" && cell.f.startsWith("=") && cell.f.length > 1 ? cell.f : undefined;
  if (!formula && cell.si && resolveFormula) {
    const resolved = resolveFormula(position.sheetId, position.row, position.column);
    if (resolved && resolved.startsWith("=") && resolved.length > 1) formula = resolved;
  }
  if (formula && formula.length > maxFormulaLength) formula = undefined;
  const style = styleFromUniver(cell.s, styles);
  const result: Cell = {
    ...(value !== undefined ? { value } : {}),
    ...(formula ? { formula } : {}),
    ...(style ? { style } : {}),
  };
  return Object.keys(result).length > 0 ? result : null;
}

function safeSheetName(raw: string | undefined, taken: Set<string>): string {
  const base =
    (raw ?? "")
      .replace(/[\\/?*[\]:]/g, " ")
      .replace(/^'+|'+$/g, "")
      .trim()
      .slice(0, maxSheetNameLength) || "Sheet";
  let name = base;
  let counter = 2;
  while (taken.has(name.toLowerCase())) {
    const suffix = ` (${counter})`;
    name = `${base.slice(0, maxSheetNameLength - suffix.length)}${suffix}`;
    counter += 1;
  }
  taken.add(name.toLowerCase());
  return name;
}

function sheetFromUniver(
  raw: UniverSheet,
  sheetId: string,
  name: string,
  styles: UniverWorkbook["styles"],
  resolveFormula: FormulaResolver | undefined,
): Sheet {
  const id = /^[A-Za-z0-9_-]{1,40}$/.test(sheetId) ? sheetId : `sheet-${Math.abs(hashText(sheetId))}`;
  const sheet: Sheet = { id, name, cells: {} };
  for (const [rowKey, columns] of Object.entries(raw.cellData ?? {})) {
    for (const [columnKey, rawCell] of Object.entries(columns ?? {})) {
      const row = Number(rowKey);
      const column = Number(columnKey);
      if (!Number.isInteger(row) || !Number.isInteger(column) || row < 0 || column < 0 || !rawCell) continue;
      const address = cellAddress({ row, column });
      if (!parseCell(address)) continue;
      const cell = cellFromUniver(rawCell, { sheetId, row, column }, styles, resolveFormula);
      if (cell) sheet.cells[address] = cell;
    }
  }
  const merges: string[] = [];
  const kept: { start: { row: number; column: number }; end: { row: number; column: number } }[] = [];
  for (const merge of raw.mergeData ?? []) {
    const range = {
      start: { row: merge.startRow, column: merge.startColumn },
      end: { row: merge.endRow, column: merge.endColumn },
    };
    const valid =
      range.start.row >= 0 &&
      range.start.column >= 0 &&
      range.end.row >= range.start.row &&
      range.end.column >= range.start.column &&
      (range.end.row > range.start.row || range.end.column > range.start.column) &&
      parseCell(cellAddress(range.end)) !== null;
    if (!valid || kept.some((other) => rangesOverlap(other, range))) continue;
    kept.push(range);
    merges.push(rangeAddress(range));
  }
  if (merges.length > 0) sheet.merges = merges.slice(0, 2_000);
  const columns: NonNullable<Sheet["columns"]> = {};
  for (const [key, data] of Object.entries(raw.columnData ?? {})) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || index >= 16_384 || !data) continue;
    const width = typeof data.w === "number" && data.w >= 1 ? Math.min(2_000, Math.round(data.w)) : undefined;
    const settings = { ...(width ? { width } : {}), ...(data.hd === 1 ? { hidden: true } : {}) };
    if (Object.keys(settings).length > 0) columns[columnLetters(index)] = settings;
  }
  if (Object.keys(columns).length > 0) sheet.columns = columns;
  const rows: NonNullable<Sheet["rows"]> = {};
  for (const [key, data] of Object.entries(raw.rowData ?? {})) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || index >= 1_048_576 || !data) continue;
    const chosen = data.h ?? (data.ia === rowHeightCodes.chosen ? defaultRowHeight : undefined);
    const height =
      typeof chosen === "number" && chosen >= 1 && data.ia !== rowHeightCodes.fitted
        ? Math.min(2_000, Math.round(chosen))
        : undefined;
    const settings = { ...(height ? { height } : {}), ...(data.hd === 1 ? { hidden: true } : {}) };
    if (Object.keys(settings).length > 0) rows[String(index + 1)] = settings;
  }
  if (Object.keys(rows).length > 0) sheet.rows = rows;
  const frozenRows = Math.min(1_000, Math.max(0, Math.floor(raw.freeze?.ySplit ?? 0)));
  const frozenColumns = Math.min(200, Math.max(0, Math.floor(raw.freeze?.xSplit ?? 0)));
  if (frozenRows > 0 || frozenColumns > 0) sheet.frozen = { rows: frozenRows, columns: frozenColumns };
  return sheet;
}

function hashText(text: string): number {
  let hash = 0;
  for (const character of text) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  return hash;
}

export type FromUniverResult = { ok: true; workbook: Workbook } | { ok: false; message: string };

export function workbookFromUniver(
  snapshot: Pick<UniverWorkbook, "sheetOrder" | "sheets"> & Partial<Pick<UniverWorkbook, "styles">>,
  options: { resolveFormula?: FormulaResolver } = {},
): FromUniverResult {
  const taken = new Set<string>();
  const usedIds = new Set<string>();
  const sheets: Sheet[] = [];
  for (const sheetId of snapshot.sheetOrder.slice(0, maxWorkbookSheets)) {
    const raw = snapshot.sheets[sheetId];
    if (!raw) continue;
    const sheet = sheetFromUniver(
      raw,
      sheetId,
      safeSheetName(raw.name, taken),
      snapshot.styles ?? {},
      options.resolveFormula,
    );
    let id = sheet.id;
    let counter = 2;
    while (usedIds.has(id)) id = `${sheet.id.slice(0, 34)}-${counter++}`;
    usedIds.add(id);
    sheets.push({ ...sheet, id });
  }
  const parsed = Workbook.safeParse({ schemaVersion: 1, sheets });
  if (!parsed.success) return { ok: false, message: parsed.error.message };
  return { ok: true, workbook: parsed.data };
}
