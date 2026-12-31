import { read, utils, write, type CellObject, type WorkSheet } from "xlsx";
import { cellAddress, parseCell, parseRange } from "./address.ts";
import {
  Workbook,
  maxCellTextLength,
  maxFormulaLength,
  maxSheetNameLength,
  maxWorkbookSheets,
  usedRange,
  type Cell,
  type CellScalar,
  type Sheet,
} from "./workbook.ts";

export const maxImportedCells = 200_000;
export const maxImportedBytes = 10_000_000;

export type ImportResult =
  { ok: true; workbook: Workbook } | { ok: false; reason: "unreadable" | "too_large" | "empty" };

const excelErrors = new Set(["#NULL!", "#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#NUM!", "#N/A", "#SPILL!", "#CALC!"]);

function sheetToWorksheet(sheet: Sheet): WorkSheet {
  const worksheet: WorkSheet = {};
  for (const [address, cell] of Object.entries(sheet.cells)) {
    const exported = cellToObject(cell);
    if (exported) worksheet[address] = exported;
  }
  const used = usedRange(sheet);
  worksheet["!ref"] = used
    ? utils.encode_range({ s: { r: 0, c: 0 }, e: { r: used.end.row, c: used.end.column } })
    : "A1";
  const merges = (sheet.merges ?? []).map((text) => parseRange(text)).filter((range) => range !== null);
  if (merges.length > 0) {
    worksheet["!merges"] = merges.map((range) => ({
      s: { r: range.start.row, c: range.start.column },
      e: { r: range.end.row, c: range.end.column },
    }));
  }
  const columns = Object.entries(sheet.columns ?? {});
  if (columns.length > 0) {
    const info: NonNullable<WorkSheet["!cols"]> = [];
    for (const [letters, settings] of columns) {
      const index = utils.decode_col(letters);
      info[index] = {
        ...(settings.width ? { wpx: settings.width } : {}),
        ...(settings.hidden ? { hidden: true } : {}),
      };
    }
    worksheet["!cols"] = info;
  }
  const rows = Object.entries(sheet.rows ?? {});
  if (rows.length > 0) {
    const info: NonNullable<WorkSheet["!rows"]> = [];
    for (const [number, settings] of rows) {
      info[Number(number) - 1] = {
        ...(settings.height ? { hpx: settings.height } : {}),
        ...(settings.hidden ? { hidden: true } : {}),
      };
    }
    worksheet["!rows"] = info;
  }
  return worksheet;
}

function scalarToObject(value: CellScalar): CellObject {
  if (typeof value === "number") return { t: "n", v: value };
  if (typeof value === "boolean") return { t: "b", v: value };
  return { t: "s", v: value };
}

function cellToObject(cell: Cell): CellObject | null {
  const format = cell.style?.numberFormat ? { z: cell.style.numberFormat } : {};
  if (cell.formula !== undefined) {
    const cached =
      cell.value === undefined || (typeof cell.value === "string" && excelErrors.has(cell.value))
        ? { t: "n" as const }
        : scalarToObject(cell.value);
    return { ...cached, f: cell.formula.slice(1), ...format };
  }
  if (cell.value === undefined) return null;
  return { ...scalarToObject(cell.value), ...format };
}

export function workbookToXlsx(workbook: Workbook): Uint8Array<ArrayBuffer> {
  const book = utils.book_new();
  for (const sheet of workbook.sheets) utils.book_append_sheet(book, sheetToWorksheet(sheet), sheet.name);
  const output: ArrayBuffer = write(book, { type: "array", bookType: "xlsx", compression: true });
  return new Uint8Array(output);
}

function objectToCell(object: CellObject): Cell | null {
  const style = typeof object.z === "string" && object.z !== "General" ? { style: { numberFormat: object.z } } : {};
  let value: CellScalar | undefined;
  if (object.t === "n" && typeof object.v === "number" && Number.isFinite(object.v)) value = object.v;
  else if (object.t === "b" && typeof object.v === "boolean") value = object.v;
  else if (object.t === "s" && typeof object.v === "string") value = object.v.slice(0, maxCellTextLength);
  else if (object.t === "e" && typeof object.w === "string") value = object.w;
  else if (object.t === "d" && object.v instanceof Date) value = object.v.toISOString();
  const formula =
    typeof object.f === "string" && object.f.length > 0 && object.f.length < maxFormulaLength
      ? { formula: `=${object.f}` }
      : {};
  const cell: Cell = { ...(value !== undefined ? { value } : {}), ...formula, ...style };
  return cell.value === undefined && cell.formula === undefined ? null : cell;
}

function uniqueSheetName(raw: string, taken: Set<string>): string {
  const base =
    raw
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

function worksheetToSheet(worksheet: WorkSheet, name: string, id: string): { sheet: Sheet; cells: number } {
  const sheet: Sheet = { id, name, cells: {} };
  let cells = 0;
  for (const [key, object] of Object.entries(worksheet)) {
    if (key.startsWith("!")) continue;
    const position = parseCell(key);
    if (!position) continue;
    const cell = objectToCell(object as CellObject);
    if (!cell) continue;
    sheet.cells[cellAddress(position)] = cell;
    cells += 1;
  }
  const merges = (worksheet["!merges"] ?? [])
    .filter((range) => range.e.r > range.s.r || range.e.c > range.s.c)
    .map((range) => utils.encode_range(range));
  if (merges.length > 0) sheet.merges = merges.slice(0, 2_000);
  const columns: NonNullable<Sheet["columns"]> = {};
  for (const [index, info] of (worksheet["!cols"] ?? []).entries()) {
    if (!info) continue;
    const width = info.wpx ?? (info.wch ? Math.round(info.wch * 7 + 5) : undefined);
    const settings = {
      ...(width ? { width: Math.min(2_000, Math.max(1, Math.round(width))) } : {}),
      ...(info.hidden ? { hidden: true } : {}),
    };
    if (Object.keys(settings).length > 0) columns[utils.encode_col(index)] = settings;
  }
  if (Object.keys(columns).length > 0) sheet.columns = columns;
  const rows: NonNullable<Sheet["rows"]> = {};
  for (const [index, info] of (worksheet["!rows"] ?? []).entries()) {
    if (!info) continue;
    const height = info.hpx ?? (info.hpt ? (info.hpt * 4) / 3 : undefined);
    const settings = {
      ...(height ? { height: Math.min(2_000, Math.max(1, Math.round(height))) } : {}),
      ...(info.hidden ? { hidden: true } : {}),
    };
    if (Object.keys(settings).length > 0) rows[String(index + 1)] = settings;
  }
  if (Object.keys(rows).length > 0) sheet.rows = rows;
  return { sheet, cells };
}

const zipSignature = [0x50, 0x4b, 0x03, 0x04];
const legacyExcelSignature = [0xd0, 0xcf, 0x11, 0xe0];

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte);
}

export function workbookFromXlsx(data: ArrayBuffer | Uint8Array): ImportResult {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.byteLength > maxImportedBytes) return { ok: false, reason: "too_large" };
  if (!startsWith(bytes, zipSignature) && !startsWith(bytes, legacyExcelSignature)) {
    return { ok: false, reason: "unreadable" };
  }
  let book: ReturnType<typeof read>;
  try {
    book = read(bytes, { type: "array", cellFormula: true, cellNF: true, cellStyles: true, cellDates: false });
  } catch {
    return { ok: false, reason: "unreadable" };
  }
  const taken = new Set<string>();
  const sheets: Sheet[] = [];
  let total = 0;
  for (const [index, rawName] of book.SheetNames.slice(0, maxWorkbookSheets).entries()) {
    const worksheet = book.Sheets[rawName];
    if (!worksheet) continue;
    const { sheet, cells } = worksheetToSheet(worksheet, uniqueSheetName(rawName, taken), `sheet-${index + 1}`);
    total += cells;
    if (total > maxImportedCells) return { ok: false, reason: "too_large" };
    sheets.push(sheet);
  }
  if (sheets.length === 0) return { ok: false, reason: "empty" };
  const parsed = Workbook.safeParse({ schemaVersion: 1, sheets });
  return parsed.success ? { ok: true, workbook: parsed.data } : { ok: false, reason: "unreadable" };
}

const csvInjectionStart = /^[=+\-@\t\r]/;

function csvField(text: string): string {
  const safe = csvInjectionStart.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) || safe !== safe.trim() ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function csvText(cell: Cell | undefined): string {
  const value = cell?.value;
  if (value === undefined) return "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") return String(value);
  return csvField(value);
}

export function sheetToCsv(sheet: Sheet): string {
  const used = usedRange(sheet);
  if (!used) return "\uFEFF";
  const lines: string[] = [];
  for (let row = 0; row <= used.end.row; row += 1) {
    const fields: string[] = [];
    for (let column = 0; column <= used.end.column; column += 1) {
      fields.push(csvText(sheet.cells[cellAddress({ row, column })]));
    }
    lines.push(fields.join(","));
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

function detectSeparator(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const counts = [",", ";", "\t"].map((separator) => ({
    separator,
    count: firstLine.split(separator).length - 1,
  }));
  counts.sort((a, b) => b.count - a.count);
  return counts[0]!.count > 0 ? counts[0]!.separator : ",";
}

export function parseCsv(text: string): string[][] {
  const source = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const separator = detectSeparator(source);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let index = 0;
  while (index < source.length) {
    const character = source[index]!;
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        field += '"';
        index += 2;
        continue;
      }
      if (character === '"') quoted = false;
      else field += character;
      index += 1;
      continue;
    }
    if (character === '"' && field === "") quoted = true;
    else if (character === separator) {
      row.push(field);
      field = "";
    } else if (character === "\n" || character === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (character === "\r" && source[index + 1] === "\n") index += 1;
    } else field += character;
    index += 1;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const plainNumber = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?$/;

function csvValue(text: string): CellScalar | undefined {
  if (text === "") return undefined;
  if (plainNumber.test(text)) {
    const number = Number(text);
    if (Number.isFinite(number)) return number;
  }
  return text.slice(0, maxCellTextLength);
}

export function workbookFromCsv(text: string, sheetName: string): ImportResult {
  if (text.length > maxImportedBytes) return { ok: false, reason: "too_large" };
  const rows = parseCsv(text);
  const sheet: Sheet = { id: "sheet-1", name: uniqueSheetName(sheetName, new Set()), cells: {} };
  let cells = 0;
  for (const [row, fields] of rows.entries()) {
    for (const [column, field] of fields.entries()) {
      const value = csvValue(field);
      if (value === undefined) continue;
      const address = cellAddress({ row, column });
      if (!parseCell(address)) return { ok: false, reason: "too_large" };
      sheet.cells[address] = { value };
      cells += 1;
      if (cells > maxImportedCells) return { ok: false, reason: "too_large" };
    }
  }
  if (cells === 0) return { ok: false, reason: "empty" };
  const parsed = Workbook.safeParse({ schemaVersion: 1, sheets: [sheet] });
  return parsed.success ? { ok: true, workbook: parsed.data } : { ok: false, reason: "unreadable" };
}
