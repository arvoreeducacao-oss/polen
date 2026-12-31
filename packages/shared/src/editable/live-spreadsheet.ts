import { z } from "zod";
import {
  cellAddress,
  columnIndex,
  columnLetters,
  maxSheetColumns,
  maxSheetRows,
  parseCell,
  parseRange,
} from "../spreadsheet/address.ts";
import type { Cell, Workbook } from "../spreadsheet/workbook.ts";

export const maxLiveReferenceRows = 20_000;
export const maxLiveReferenceColumns = 1_000;

const referenceStart = "";
const referencePart = "";
const referenceEnd = "";
const markerPattern = /[-]/;
const tokenPattern = /([^]*)/g;

export type LiveLineAxis = "rows" | "columns";

const LiveCell = z.looseObject({
  formula: z.string().optional(),
  formulaText: z.string().optional(),
});

const LiveSheet = z.looseObject({
  id: z.string(),
  name: z.string(),
  rows: z.array(z.string()),
  columns: z.array(z.string()),
  cells: z.record(z.string(), LiveCell),
  rowSettings: z.record(z.string(), z.unknown()).optional(),
  columnSettings: z.record(z.string(), z.unknown()).optional(),
  merges: z.array(z.tuple([z.string(), z.string(), z.string(), z.string()])).optional(),
});

const LiveWorkbook = z.looseObject({ sheets: z.array(LiveSheet) });

export type LiveSheet = z.infer<typeof LiveSheet>;
export type LiveWorkbook = z.infer<typeof LiveWorkbook>;

type Lines = { rows: string[]; columns: string[] };

type SheetLines = Lines & { id: string; name: string };

const linePrefix: Record<LiveLineAxis, string> = { rows: "r", columns: "c" };

export function cellKeyOf(rowId: string, columnId: string): string {
  return `${rowId}:${columnId}`;
}

export function idsOfCellKey(key: string): { rowId: string; columnId: string } | null {
  const parts = key.split(":");
  return parts.length === 2 && parts[0] && parts[1] ? { rowId: parts[0], columnId: parts[1] } : null;
}

export function newLiveLineId(axis: LiveLineAxis): string {
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
  const bytes = new Uint8Array(10);
  globalThis.crypto.getRandomValues(bytes);
  let body = "";
  for (const byte of bytes) body += alphabet[byte % alphabet.length];
  return `${linePrefix[axis]}_${body}`;
}

export function extendLiveLines(ids: string[], length: number, axis: LiveLineAxis): string[] {
  if (ids.length >= length) return [];
  const taken = new Set(ids);
  const added: string[] = [];
  while (ids.length < length) {
    const last = ids.at(-1);
    const counted = last ? new RegExp(`^${linePrefix[axis]}(\\d+)$`).exec(last) : null;
    let id =
      last === undefined ? `${linePrefix[axis]}1` : counted ? `${linePrefix[axis]}${Number(counted[1]) + 1}` : "";
    if (!id || taken.has(id)) {
      const base = (last ?? linePrefix[axis]).replace(/~\d+$/, "");
      const after = /~(\d+)$/.exec(last ?? "");
      let step = after ? Number(after[1]) + 1 : 1;
      while (taken.has(`${base}~${step}`)) step += 1;
      id = `${base}~${step}`;
    }
    taken.add(id);
    ids.push(id);
    added.push(id);
  }
  return added;
}

function sheetNameOf(prefix: string): string {
  const name = prefix.slice(0, -1);
  return name.startsWith("'") ? name.slice(1, -1).replaceAll("''", "'") : name;
}

const isWordCharacter = (character: string | undefined) => character !== undefined && /[A-Za-z0-9_.$]/.test(character);

const quotedPrefixPattern = /'(?:[^']|'')+'!/y;
const barePrefixPattern = /[A-Za-z_][A-Za-z0-9_.]*!/y;
const areaPattern = /(\$?)([A-Za-z]{1,3})(\$?)([0-9]{1,7})(?::(\$?)([A-Za-z]{1,3})(\$?)([0-9]{1,7}))?/y;
const columnsPattern = /(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})/y;
const rowsPattern = /(\$?)([0-9]{1,7}):(\$?)([0-9]{1,7})/y;

type Reference =
  | { type: "c"; absolute: string; rows: number[]; columns: number[] }
  | { type: "a"; absolute: string; rows: number[]; columns: number[] }
  | { type: "C"; absolute: string; rows: number[]; columns: number[] }
  | { type: "R"; absolute: string; rows: number[]; columns: number[] };

function flag(sign: string | undefined): string {
  return sign === "$" ? "$" : "-";
}

function rowNumber(text: string | undefined): number | null {
  const row = Number(text);
  return Number.isInteger(row) && row >= 1 && row <= maxSheetRows ? row - 1 : null;
}

function readReference(formula: string, at: number): { reference: Reference; end: number } | null {
  const ends = (end: number) =>
    !isWordCharacter(formula[end]) && formula[end] !== "(" && formula[end] !== "!" && formula[end] !== ":";
  areaPattern.lastIndex = at;
  const area = areaPattern.exec(formula);
  if (area && ends(areaPattern.lastIndex)) {
    const firstColumn = columnIndex(area[2] ?? "");
    const firstRow = rowNumber(area[4]);
    if (firstColumn === null || firstRow === null) return null;
    if (area[6] === undefined) {
      return {
        reference: { type: "c", absolute: flag(area[1]) + flag(area[3]), rows: [firstRow], columns: [firstColumn] },
        end: areaPattern.lastIndex,
      };
    }
    const lastColumn = columnIndex(area[6]);
    const lastRow = rowNumber(area[8]);
    if (lastColumn === null || lastRow === null) return null;
    return {
      reference: {
        type: "a",
        absolute: flag(area[1]) + flag(area[3]) + flag(area[5]) + flag(area[7]),
        rows: [firstRow, lastRow],
        columns: [firstColumn, lastColumn],
      },
      end: areaPattern.lastIndex,
    };
  }
  columnsPattern.lastIndex = at;
  const columns = columnsPattern.exec(formula);
  if (columns && ends(columnsPattern.lastIndex)) {
    const first = columnIndex(columns[2] ?? "");
    const last = columnIndex(columns[4] ?? "");
    if (first === null || last === null) return null;
    return {
      reference: { type: "C", absolute: flag(columns[1]) + flag(columns[3]), rows: [], columns: [first, last] },
      end: columnsPattern.lastIndex,
    };
  }
  rowsPattern.lastIndex = at;
  const rows = rowsPattern.exec(formula);
  if (rows && ends(rowsPattern.lastIndex)) {
    const first = rowNumber(rows[2]);
    const last = rowNumber(rows[4]);
    if (first === null || last === null) return null;
    return {
      reference: { type: "R", absolute: flag(rows[1]) + flag(rows[3]), rows: [first, last], columns: [] },
      end: rowsPattern.lastIndex,
    };
  }
  return null;
}

function stringEnd(formula: string, at: number, quote: string): number {
  let index = at + 1;
  while (index < formula.length) {
    if (formula[index] === quote) {
      if (formula[index + 1] === quote) {
        index += 2;
        continue;
      }
      return index + 1;
    }
    index += 1;
  }
  return formula.length;
}

type FormulaContext = { sheet: SheetLines; byName: (name: string) => SheetLines | null };

function encodeFormula(formula: string, context: FormulaContext): string | null {
  if (markerPattern.test(formula)) return null;
  let result = "";
  let index = 0;
  while (index < formula.length) {
    const character = formula[index] ?? "";
    if (character === '"') {
      const end = stringEnd(formula, index, '"');
      result += formula.slice(index, end);
      index = end;
      continue;
    }
    if (isWordCharacter(formula[index - 1]) || formula[index - 1] === "'") {
      result += character;
      index += 1;
      continue;
    }
    let prefix = "";
    let sheet: SheetLines | null = context.sheet;
    const prefixPattern = character === "'" ? quotedPrefixPattern : barePrefixPattern;
    prefixPattern.lastIndex = index;
    const prefixMatch = prefixPattern.exec(formula);
    if (prefixMatch) {
      prefix = prefixMatch[0];
      sheet = context.byName(sheetNameOf(prefix));
    } else if (character === "'") {
      const end = stringEnd(formula, index, "'");
      result += formula.slice(index, end);
      index = end;
      continue;
    }
    const read = readReference(formula, index + prefix.length);
    if (!read) {
      result += prefix || character;
      index += prefix.length || 1;
      continue;
    }
    const text = formula.slice(index, read.end);
    const { reference } = read;
    const fits =
      reference.rows.every((row) => row < maxLiveReferenceRows) &&
      reference.columns.every((column) => column < maxLiveReferenceColumns);
    if (!sheet || !fits) {
      result += text;
      index = read.end;
      continue;
    }
    const neededRows = Math.max(0, ...reference.rows.map((row) => row + 1));
    const neededColumns = Math.max(0, ...reference.columns.map((column) => column + 1));
    extendLiveLines(sheet.rows, neededRows, "rows");
    extendLiveLines(sheet.columns, neededColumns, "columns");
    const ids = [
      ...reference.rows.map((row) => sheet.rows[row] ?? ""),
      ...reference.columns.map((column) => sheet.columns[column] ?? ""),
    ];
    const ordered =
      reference.type === "c" || reference.type === "a"
        ? reference.rows.flatMap((row, at) => [sheet.rows[row] ?? "", sheet.columns[reference.columns[at] ?? 0] ?? ""])
        : ids;
    result += `${prefix}${referenceStart}${[reference.type, sheet.id, reference.absolute, ...ordered].join(referencePart)}${referenceEnd}`;
    index = read.end;
  }
  return result;
}

type ReadLines = { rows: Map<string, number>; columns: Map<string, number> };

function decodeFormula(encoded: string, sheets: ReadonlyMap<string, ReadLines>): string {
  return encoded.replace(tokenPattern, (_token, body: string) => {
    const [type, sheetId, absolute = "", ...ids] = body.split(referencePart);
    const lines = sheets.get(sheetId ?? "");
    if (!lines) return "#REF!";
    const sign = (at: number) => (absolute[at] === "$" ? "$" : "");
    const cell = (rowId: string | undefined, columnId: string | undefined, at: number) => {
      const row = lines.rows.get(rowId ?? "");
      const column = lines.columns.get(columnId ?? "");
      if (row === undefined || column === undefined) return null;
      return `${sign(at)}${columnLetters(column)}${sign(at + 1)}${row + 1}`;
    };
    if (type === "c") return cell(ids[0], ids[1], 0) ?? "#REF!";
    if (type === "a") {
      const first = cell(ids[0], ids[1], 0);
      const last = cell(ids[2], ids[3], 2);
      return first && last ? `${first}:${last}` : "#REF!";
    }
    if (type === "C") {
      const first = lines.columns.get(ids[0] ?? "");
      const last = lines.columns.get(ids[1] ?? "");
      if (first === undefined || last === undefined) return "#REF!";
      return `${sign(0)}${columnLetters(first)}:${sign(1)}${columnLetters(last)}`;
    }
    if (type === "R") {
      const first = lines.rows.get(ids[0] ?? "");
      const last = lines.rows.get(ids[1] ?? "");
      if (first === undefined || last === undefined) return "#REF!";
      return `${sign(0)}${first + 1}:${sign(1)}${last + 1}`;
    }
    return "#REF!";
  });
}

export type ShrunkReference = {
  sheetId: string;
  axis: LiveLineAxis;
  removed: ReadonlySet<string>;
  order: readonly string[];
};

export function formulaRangeShrinker(change: ShrunkReference): (encoded: string) => string {
  const position = new Map(change.order.map((id, at) => [id, at]));
  const surviving = (from: string, to: string, forward: boolean): string | null => {
    const start = position.get(from);
    const end = position.get(to);
    if (start === undefined || end === undefined) return null;
    const step = forward ? 1 : -1;
    for (let at = start; forward ? at <= end : at >= end; at += step) {
      const id = change.order[at];
      if (id !== undefined && !change.removed.has(id)) return id;
    }
    return null;
  };
  return (encoded) =>
    encoded.replace(tokenPattern, (token, body: string) => {
      const parts = body.split(referencePart);
      const [type, sheetId] = parts;
      if (sheetId !== change.sheetId) return token;
      const slots =
        type === "a"
          ? change.axis === "rows"
            ? [3, 5]
            : [4, 6]
          : type === (change.axis === "rows" ? "R" : "C")
            ? [3, 4]
            : [];
      if (slots.length !== 2) return token;
      const [firstSlot = 0, lastSlot = 0] = slots;
      const first = parts[firstSlot] ?? "";
      const last = parts[lastSlot] ?? "";
      if (!change.removed.has(first) && !change.removed.has(last)) return token;
      const ascending = (position.get(first) ?? 0) <= (position.get(last) ?? 0);
      const low = ascending ? first : last;
      const high = ascending ? last : first;
      const newLow = surviving(low, high, true);
      const newHigh = surviving(high, low, false);
      if (!newLow || !newHigh) return token;
      parts[firstSlot] = ascending ? newLow : newHigh;
      parts[lastSlot] = ascending ? newHigh : newLow;
      return `${referenceStart}${parts.join(referencePart)}${referenceEnd}`;
    });
}

function maxPosition(keys: Iterable<string>, read: (key: string) => number | null): number {
  let highest = 0;
  for (const key of keys) {
    const position = read(key);
    if (position !== null) highest = Math.max(highest, position + 1);
  }
  return highest;
}

export function liveWorkbookOf(workbook: Workbook, current: unknown): LiveWorkbook {
  const previous = LiveWorkbook.safeParse(current);
  const lines: SheetLines[] = workbook.sheets.map((sheet) => {
    const known = previous.success ? previous.data.sheets.find((candidate) => candidate.id === sheet.id) : undefined;
    return { id: sheet.id, name: sheet.name, rows: [...(known?.rows ?? [])], columns: [...(known?.columns ?? [])] };
  });
  workbook.sheets.forEach((sheet, at) => {
    const sheetLines = lines[at];
    if (!sheetLines) return;
    const merges = (sheet.merges ?? []).map((text) => parseRange(text)).filter((range) => range !== null);
    const neededRows = Math.max(
      maxPosition(Object.keys(sheet.cells), (key) => parseCell(key)?.row ?? null),
      maxPosition(Object.keys(sheet.rows ?? {}), (key) => rowNumber(key)),
      ...merges.map((range) => range.end.row + 1),
      sheet.frozen?.rows ?? 0,
    );
    const neededColumns = Math.max(
      maxPosition(Object.keys(sheet.cells), (key) => parseCell(key)?.column ?? null),
      maxPosition(Object.keys(sheet.columns ?? {}), (key) => columnIndex(key)),
      ...merges.map((range) => range.end.column + 1),
      sheet.frozen?.columns ?? 0,
      0,
    );
    extendLiveLines(sheetLines.rows, Math.min(neededRows, maxSheetRows), "rows");
    extendLiveLines(sheetLines.columns, Math.min(neededColumns, maxSheetColumns), "columns");
  });
  const byName = (name: string) => lines.find((sheet) => sheet.name.toLowerCase() === name.toLowerCase()) ?? null;
  const sheets = workbook.sheets.map((sheet, at): LiveSheet => {
    const sheetLines = lines[at] ?? { id: sheet.id, name: sheet.name, rows: [], columns: [] };
    const cells: LiveSheet["cells"] = {};
    for (const [address, cell] of Object.entries(sheet.cells)) {
      const position = parseCell(address);
      const rowId = position ? sheetLines.rows[position.row] : undefined;
      const columnId = position ? sheetLines.columns[position.column] : undefined;
      if (!rowId || !columnId) continue;
      const { formula, ...rest } = cell;
      const encoded = formula === undefined ? undefined : encodeFormula(formula, { sheet: sheetLines, byName });
      cells[cellKeyOf(rowId, columnId)] = {
        ...rest,
        ...(formula === undefined ? {} : encoded === null ? { formulaText: formula } : { formula: encoded }),
      };
    }
    const rowSettings = sheet.rows
      ? Object.fromEntries(
          Object.entries(sheet.rows).flatMap(([key, settings]) => {
            const row = rowNumber(key);
            const id = row === null ? undefined : sheetLines.rows[row];
            return id ? [[id, settings]] : [];
          }),
        )
      : undefined;
    const columnSettings = sheet.columns
      ? Object.fromEntries(
          Object.entries(sheet.columns).flatMap(([key, settings]) => {
            const column = columnIndex(key);
            const id = column === null ? undefined : sheetLines.columns[column];
            return id ? [[id, settings]] : [];
          }),
        )
      : undefined;
    const merges = sheet.merges?.flatMap((text): [string, string, string, string][] => {
      const range = parseRange(text);
      if (!range) return [];
      const ids = [
        sheetLines.rows[range.start.row],
        sheetLines.columns[range.start.column],
        sheetLines.rows[range.end.row],
        sheetLines.columns[range.end.column],
      ];
      return ids.every((id): id is string => id !== undefined) ? [ids as [string, string, string, string]] : [];
    });
    const { cells: _cells, rows: _rows, columns: _columns, merges: _merges, ...kept } = sheet;
    return {
      ...kept,
      rows: sheetLines.rows,
      columns: sheetLines.columns,
      cells,
      ...(rowSettings ? { rowSettings } : {}),
      ...(columnSettings ? { columnSettings } : {}),
      ...(merges ? { merges } : {}),
    };
  });
  const { sheets: _sheets, ...rest } = workbook;
  return { ...rest, sheets };
}

function positionsOf(ids: readonly string[]): Map<string, number> {
  const positions = new Map<string, number>();
  for (const id of ids) if (!positions.has(id)) positions.set(id, positions.size);
  return positions;
}

function linesOf(sheet: LiveSheet): ReadLines {
  return { rows: positionsOf(sheet.rows), columns: positionsOf(sheet.columns) };
}

export function workbookOfLive(stored: Record<string, unknown>): Record<string, unknown> {
  const parsed = LiveWorkbook.safeParse(stored);
  if (!parsed.success) return stored;
  const lines = new Map(parsed.data.sheets.map((sheet) => [sheet.id, linesOf(sheet)]));
  const sheets = parsed.data.sheets.map((sheet) => {
    const sheetLines = lines.get(sheet.id) ?? linesOf(sheet);
    const cells: Record<string, unknown> = {};
    for (const [key, cell] of Object.entries(sheet.cells)) {
      const ids = idsOfCellKey(key);
      const row = ids ? sheetLines.rows.get(ids.rowId) : undefined;
      const column = ids ? sheetLines.columns.get(ids.columnId) : undefined;
      if (row === undefined || column === undefined) continue;
      const { formula, formulaText, ...rest } = cell;
      const text = formula === undefined ? formulaText : decodeFormula(formula, lines);
      Object.defineProperty(cells, cellAddress({ row, column }), {
        value: { ...rest, ...(text === undefined ? {} : { formula: text }) },
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    const positioned = (
      settings: Record<string, unknown> | undefined,
      positions: Map<string, number>,
      name: (at: number) => string,
    ) =>
      settings
        ? Object.fromEntries(
            Object.entries(settings).flatMap(([id, value]) => {
              const at = positions.get(id);
              return at === undefined ? [] : [[name(at), value]];
            }),
          )
        : undefined;
    const rows = positioned(sheet.rowSettings, sheetLines.rows, (at) => String(at + 1));
    const columns = positioned(sheet.columnSettings, sheetLines.columns, columnLetters);
    const merges = sheet.merges?.flatMap(([startRow, startColumn, endRow, endColumn]) => {
      const rowsAt = [sheetLines.rows.get(startRow), sheetLines.rows.get(endRow)];
      const columnsAt = [sheetLines.columns.get(startColumn), sheetLines.columns.get(endColumn)];
      if (rowsAt.some((at) => at === undefined) || columnsAt.some((at) => at === undefined)) return [];
      const [firstRow = 0, lastRow = 0] = rowsAt as number[];
      const [firstColumn = 0, lastColumn = 0] = columnsAt as number[];
      const start = cellAddress({ row: Math.min(firstRow, lastRow), column: Math.min(firstColumn, lastColumn) });
      const end = cellAddress({ row: Math.max(firstRow, lastRow), column: Math.max(firstColumn, lastColumn) });
      return [`${start}:${end}`];
    });
    const {
      rows: _rows,
      columns: _columns,
      cells: _cells,
      rowSettings: _rowSettings,
      columnSettings: _columnSettings,
      merges: _merges,
      ...kept
    } = sheet;
    return {
      ...kept,
      cells,
      ...(columns ? { columns } : {}),
      ...(rows ? { rows } : {}),
      ...(merges ? { merges } : {}),
    };
  });
  return { ...parsed.data, sheets };
}

export type LiveCellChange = { address: string; cell: Cell | null };

export type StoredCellChange = { key: string; address: string; cell: Record<string, unknown> | null };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringsIn(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
}

function storedSheetLines(stored: Record<string, unknown>): SheetLines[] {
  const sheets = Array.isArray(stored.sheets) ? stored.sheets.filter(isRecord) : [];
  return sheets.flatMap((sheet) =>
    typeof sheet.id === "string" && typeof sheet.name === "string"
      ? [{ id: sheet.id, name: sheet.name, rows: stringsIn(sheet.rows), columns: stringsIn(sheet.columns) }]
      : [],
  );
}

export function storedCellsOf(
  stored: Record<string, unknown>,
  sheetId: string,
  changes: readonly LiveCellChange[],
): StoredCellChange[] | null {
  const lines = storedSheetLines(stored);
  const sheet = lines.find((candidate) => candidate.id === sheetId);
  if (!sheet) return null;
  const lengths = lines.map((candidate) => candidate.rows.length + candidate.columns.length);
  const byName = (name: string) =>
    lines.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase()) ?? null;
  const result: StoredCellChange[] = [];
  for (const { address, cell } of changes) {
    const position = parseCell(address);
    const rowId = position ? sheet.rows[position.row] : undefined;
    const columnId = position ? sheet.columns[position.column] : undefined;
    if (!rowId || !columnId) return null;
    const key = cellKeyOf(rowId, columnId);
    if (!cell) {
      result.push({ key, address, cell: null });
      continue;
    }
    const { formula, ...rest } = cell;
    const encoded = formula === undefined ? undefined : encodeFormula(formula, { sheet, byName });
    result.push({
      key,
      address,
      cell: {
        ...rest,
        ...(formula === undefined ? {} : encoded === null ? { formulaText: formula } : { formula: encoded }),
      },
    });
  }
  const grew = lines.some((candidate, at) => candidate.rows.length + candidate.columns.length !== lengths[at]);
  return grew ? null : result;
}

export function liveCellsOf(
  stored: Record<string, unknown>,
  sheetId: string,
  keys: Iterable<string>,
): LiveCellChange[] {
  const sheets = Array.isArray(stored.sheets) ? stored.sheets.filter(isRecord) : [];
  const lines = new Map(
    storedSheetLines(stored).map((sheet) => [
      sheet.id,
      { rows: positionsOf(sheet.rows), columns: positionsOf(sheet.columns) },
    ]),
  );
  const sheetLines = lines.get(sheetId);
  const cells = sheets.find((sheet) => sheet.id === sheetId)?.cells;
  if (!sheetLines || !isRecord(cells)) return [];
  const changes: LiveCellChange[] = [];
  for (const key of keys) {
    const ids = idsOfCellKey(key);
    const row = ids ? sheetLines.rows.get(ids.rowId) : undefined;
    const column = ids ? sheetLines.columns.get(ids.columnId) : undefined;
    if (row === undefined || column === undefined) continue;
    const address = cellAddress({ row, column });
    const stored = Object.hasOwn(cells, key) ? cells[key] : undefined;
    if (!isRecord(stored)) {
      changes.push({ address, cell: null });
      continue;
    }
    const { formula, formulaText, ...rest } = stored;
    const text = typeof formula === "string" ? decodeFormula(formula, lines) : formulaText;
    changes.push({ address, cell: { ...rest, ...(typeof text === "string" ? { formula: text } : {}) } as Cell });
  }
  return changes;
}
