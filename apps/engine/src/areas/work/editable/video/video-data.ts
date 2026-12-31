import { videoTable, VideoDataError, type VideoDataInput, type VideoTable, type VideoTableValue } from "@polen/shared";
import { parseCell, type Sheet } from "@polen/shared/spreadsheet";
import { maxImportedBytes, parseCsv, workbookFromXlsx } from "@polen/shared/spreadsheet/office-files";
import { isWorkbookFile } from "../../../../files/spreadsheet-text.ts";
import { zipInflatesWithin } from "../../../../files/zip-limits.ts";

export type DataFile = { name: string; mime: string; bytes: Uint8Array };

type Rows = (VideoTableValue | undefined)[][];

const dayMs = 86_400_000;
const firstExcelDay = Date.UTC(1899, 11, 30);

function isDateFormat(format: string | undefined): boolean {
  return /[dy]/i.test((format ?? "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, ""));
}

function dateText(serial: number): string {
  const text = new Date(firstExcelDay + Math.round(serial * 1440) * 60_000).toISOString();
  return serial % 1 === 0 ? text.slice(0, 10) : text.slice(0, 16);
}

function isDaySerial(value: number): boolean {
  return value > 0 && value * dayMs < 8.64e15 / 2;
}

function sheetRows(sheet: Sheet): Rows {
  const rows = new Map<number, Map<number, VideoTableValue>>();
  const columns = new Set<number>();
  for (const [address, { value, style }] of Object.entries(sheet.cells)) {
    const place = parseCell(address);
    if (!place || value === undefined || value === "") continue;
    const row = rows.get(place.row) ?? new Map<number, VideoTableValue>();
    rows.set(place.row, row);
    columns.add(place.column);
    if (typeof value === "number" && isDateFormat(style?.numberFormat) && isDaySerial(value)) {
      row.set(place.column, dateText(value));
    } else row.set(place.column, typeof value === "boolean" ? String(value) : value);
  }
  const across = [...columns].sort((a, b) => a - b);
  return [...rows].sort(([a], [b]) => a - b).map(([, row]) => across.map((column) => row.get(column)));
}

function workbookRows({ name, bytes }: DataFile, wanted: string | undefined): Rows {
  const read = zipInflatesWithin(bytes) ? workbookFromXlsx(bytes) : null;
  if (!read?.ok) throw new VideoDataError(`${name} could not be read as a spreadsheet.`);
  const { sheets } = read.workbook;
  const sheet = wanted ? sheets.find((each) => each.name.toLowerCase() === wanted.toLowerCase()) : sheets[0];
  if (!sheet) {
    const names = sheets.map((each) => each.name).join(", ");
    throw new VideoDataError(`${name} has no sheet ${JSON.stringify(wanted)}. It has: ${names}.`);
  }
  return sheetRows(sheet);
}

function jsonValue(value: unknown): VideoTableValue {
  if (typeof value === "number" || typeof value === "string") return value;
  return value === null || value === undefined ? null : typeof value === "boolean" ? String(value) : null;
}

function jsonRows(name: string, text: string): Rows {
  const wrong = new VideoDataError(`${name} must be a JSON list of objects, one for each row.`);
  let list: unknown;
  try {
    list = JSON.parse(text);
  } catch {
    throw wrong;
  }
  if (!Array.isArray(list) || !list.every((row) => typeof row === "object" && row !== null && !Array.isArray(row))) {
    throw wrong;
  }
  const records = list as Record<string, unknown>[];
  const columns = [...new Set(records.flatMap((record) => Object.keys(record)))];
  return [columns, ...records.map((record) => columns.map((column) => jsonValue(record[column])))];
}

export function videoTableFromFile(input: VideoDataInput, file: DataFile): VideoTable {
  if (file.bytes.byteLength > maxImportedBytes) throw new VideoDataError(`${file.name} is too large.`);
  const source = { name: input.name, file: file.name, columns: input.columns };
  if (isWorkbookFile(file)) return videoTable(source, workbookRows(file, input.sheet));
  const text = new TextDecoder().decode(file.bytes);
  if (/\.json$/i.test(file.name) || file.mime === "application/json") {
    return videoTable(source, jsonRows(file.name, text));
  }
  if (!/\.(csv|tsv|txt)$/i.test(file.name) && !file.mime.startsWith("text/")) {
    throw new VideoDataError(`${file.name} is not a CSV, Excel or JSON file.`);
  }
  return videoTable(source, parseCsv(text));
}
