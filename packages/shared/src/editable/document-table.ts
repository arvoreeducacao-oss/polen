import {
  imageStyleKey,
  inlineImageId,
  documentCellContent,
  documentInlineText,
  documentOptionColors,
  maxColumnOptionLabel,
  maxColumnOptions,
  type DocumentColumn,
  type DocumentColumnOption,
  type DocumentInline,
  type DocumentOptionColor,
  type DocumentTable,
} from "./document.ts";

export const documentColumnTypes = [
  "text",
  "option",
  "person",
  "date",
  "checkbox",
  "number",
  "link",
  "image",
  "id",
] as const;
export type DocumentColumnType = (typeof documentColumnTypes)[number];

export const optionStyleKey = "option";
export const dateStyleKey = "date";
export const checkStyleKey = "check";
export const checkedMark = "\u2611";
export const uncheckedMark = "\u2610";

const valueStyleKeys = [optionStyleKey, dateStyleKey, checkStyleKey, imageStyleKey];

const autoOptionColors: readonly DocumentOptionColor[] = [
  "honey",
  "sky",
  "water",
  "lilac",
  "coral",
  "rose",
  "ruby",
  "gray",
];

type TableCell = DocumentTable["rows"][number]["cells"][number];

export function tableWidth(table: DocumentTable): number {
  return Math.max(0, ...table.rows.map((row) => row.cells.length));
}

export function columnTypeOf(table: DocumentTable, index: number): DocumentColumnType {
  const type = table.columns?.[index]?.type ?? "text";
  return (documentColumnTypes as readonly string[]).includes(type) ? (type as DocumentColumnType) : "text";
}

export function columnOptions(table: DocumentTable, index: number): DocumentColumnOption[] {
  return columnTypeOf(table, index) === "option" ? (table.columns?.[index]?.options ?? []) : [];
}

export function columnHeader(table: DocumentTable, index: number): string {
  if (!table.headerRows) return "";
  const cell = table.rows[0]?.cells[index];
  return cell ? documentInlineText(documentCellContent(cell)).trim() : "";
}

export function columnName(table: DocumentTable, index: number): string {
  return columnHeader(table, index) || `column ${index + 1}`;
}

export function optionStyleValue(option: Pick<DocumentColumnOption, "id" | "color">): string {
  return `${option.color}:${option.id}`;
}

export function optionOfStyle(value: unknown): { id: string; color: DocumentOptionColor } | null {
  if (typeof value !== "string") return null;
  const [color, id] = value.split(":");
  if (!id || !(documentOptionColors as readonly string[]).includes(color ?? "")) return null;
  return { id, color: color as DocumentOptionColor };
}

export function optionCell(option: DocumentColumnOption): DocumentInline[] {
  return [{ type: "text", text: option.label, styles: { [optionStyleKey]: optionStyleValue(option) } }];
}

export function cellOptionId(content: DocumentInline[]): string | null {
  for (const inline of content) {
    if (inline.type !== "text") continue;
    const option = optionOfStyle(inline.styles?.[optionStyleKey]);
    if (option) return option.id;
  }
  return null;
}

function withoutStyles(content: DocumentInline[], keys: readonly string[]): DocumentInline[] {
  return content.map((inline) => {
    if (inline.type !== "text" || !inline.styles || !keys.some((key) => key in (inline.styles ?? {}))) return inline;
    const styles = Object.fromEntries(Object.entries(inline.styles).filter(([key]) => !keys.includes(key)));
    return { ...inline, styles };
  });
}

function withoutOptionStyle(content: DocumentInline[]): DocumentInline[] {
  return withoutStyles(content, [optionStyleKey]);
}

function styleValue(content: DocumentInline[], key: string): string | null {
  for (const inline of content) {
    const value = inline.type === "text" ? inline.styles?.[key] : undefined;
    if (typeof value === "string") return value;
  }
  return null;
}

export function parseCellDate(text: string): string | null {
  const value = text.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  const local = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  const [year, month, day] = iso
    ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    : local
      ? [Number(local[3]), Number(local[2]), Number(local[1])]
      : [0, 0, 0];
  if (!year) return null;
  const date = new Date(Date.UTC(2000, month - 1, day));
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

export function dateCell(isoDate: string): DocumentInline[] {
  return [{ type: "text", text: isoDate, styles: { [dateStyleKey]: isoDate } }];
}

export function cellDate(content: DocumentInline[]): string | null {
  const value = styleValue(content, dateStyleKey);
  return value ? parseCellDate(value) : null;
}

const checkedWords = new Set([checkedMark, "x", "[x]", "yes", "true", "done", "sim", "feito", "1", "\u2713", "\u2714"]);
const uncheckedWords = new Set([uncheckedMark, "", "[ ]", "no", "false", "not done", "n\u00e3o", "0"]);

export function parseCellCheck(text: string): boolean | null {
  const value = text.trim().toLowerCase();
  if (checkedWords.has(value)) return true;
  if (uncheckedWords.has(value)) return false;
  return null;
}

export function checkCell(checked: boolean): DocumentInline[] {
  return [
    { type: "text", text: checked ? checkedMark : uncheckedMark, styles: { [checkStyleKey]: checked ? "1" : "0" } },
  ];
}

export function cellChecked(content: DocumentInline[]): boolean | null {
  const value = styleValue(content, checkStyleKey);
  return value === null ? null : value === "1";
}

export const maxImageCellName = 120;

export function imageCell(fileId: string, name: string): DocumentInline[] {
  const label = name.replace(/\s+/g, " ").trim().slice(0, maxImageCellName) || "image";
  return [{ type: "text", text: label, styles: { [imageStyleKey]: fileId } }];
}

export function cellImage(content: DocumentInline[]): { fileId: string; name: string } | null {
  for (const inline of content) {
    const fileId = inlineImageId(inline);
    if (fileId && inline.type === "text") return { fileId, name: inline.text };
  }
  return null;
}

export function parseCellNumber(text: string): number | null {
  const value = text.trim().replaceAll(" ", "");
  if (!/^[-+]?\d+([.,]\d+)?$/.test(value)) return null;
  const parsed = Number(value.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeCell(type: DocumentColumnType, content: DocumentInline[]): DocumentInline[] {
  const text = documentInlineText(content);
  if (type === "date") {
    if (cellDate(content)) return content;
    const date = parseCellDate(text);
    return date ? dateCell(date) : withoutStyles(content, [dateStyleKey]);
  }
  if (type === "checkbox") {
    if (cellChecked(content) !== null) return content;
    const checked = parseCellCheck(text);
    return checked === null ? content : checkCell(checked);
  }
  return content;
}

function alignedRight(table: DocumentTable, index: number): DocumentTable {
  return {
    ...table,
    rows: table.rows.map((row, rowIndex) => {
      const cell = row.cells[index];
      if (rowIndex < (table.headerRows ?? 0)) return row;
      if (!cell || (!Array.isArray(cell) && cell.props?.textAlignment === "right")) return row;
      const aligned = Array.isArray(cell)
        ? { type: "tableCell" as const, props: { textAlignment: "right" }, content: cell }
        : { ...cell, props: { ...cell.props, textAlignment: "right" } };
      return { ...row, cells: row.cells.map((known, at) => (at === index ? aligned : known)) };
    }),
  };
}

export const maxRowNumber = 999_999_999;

export function parseRowNumber(text: string): number | null {
  const value = text.trim();
  if (!/^\d{1,9}$/.test(value)) return null;
  const parsed = Number(value);
  return parsed >= 1 ? parsed : null;
}

function storedRowCounter(value: unknown): number | null {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d{1,10}$/.test(value.trim())
        ? Number(value)
        : null;
  return parsed !== null && Number.isInteger(parsed) && parsed >= 1 && parsed <= maxRowNumber + 1 ? parsed : null;
}

function rowNumberOf(text: string, counter: number | null): number | null {
  const parsed = parseRowNumber(text);
  if (parsed === null || counter === null || parsed < counter) return parsed;
  const glued = /^(\d+?)\1+$/.exec(text.trim());
  const single = glued?.[1] ? parseRowNumber(glued[1]) : null;
  return single !== null && single < counter ? single : parsed;
}

function rowNumberCell(number: number): DocumentInline[] {
  return [{ type: "text", text: String(number), styles: {} }];
}

function numberedColumn(table: DocumentTable, index: number, renumberRepeats: boolean): DocumentTable {
  const headerRows = table.headerRows ?? 0;
  const stored = storedRowCounter(table.columns?.[index]?.next);
  const numbers = table.rows.map((row, rowIndex) => {
    const cell = row.cells[index];
    return rowIndex < headerRows || !cell ? null : rowNumberOf(documentInlineText(documentCellContent(cell)), stored);
  });
  const highest = numbers.reduce<number>((top, number) => (number !== null && number > top ? number : top), 0);
  let next = Math.max(stored ?? 1, highest + 1);
  const seen = new Set<number>();
  const rows = table.rows.map((row, rowIndex) => {
    const cell = row.cells[index];
    if (rowIndex < headerRows || !cell) return row;
    const known = numbers[rowIndex] ?? null;
    let number = known;
    if (number === null || (renumberRepeats && seen.has(number))) {
      if (next > maxRowNumber) return row;
      number = next;
      next = number + 1;
    }
    seen.add(number);
    if (number === known && documentInlineText(documentCellContent(cell)) === String(number)) return row;
    return {
      ...row,
      cells: row.cells.map((known, at) => (at === index ? withCellContent(known, rowNumberCell(number)) : known)),
    };
  });
  const filled = { ...table, rows };
  const column = filled.columns?.[index];
  const numbered = column?.next === next ? filled : withColumn(filled, index, { ...column, type: "id", next });
  return alignedRight(numbered, index);
}

export function normalizeTypedTable(
  table: DocumentTable,
  options: { renumberRepeatedIds?: boolean } = {},
): DocumentTable {
  let next = table;
  for (let index = 0; index < tableWidth(table); index += 1) {
    const type = columnTypeOf(table, index);
    if (type === "date" || type === "checkbox") {
      next = mapColumnCells(next, index, (content) => normalizeCell(type, content));
    }
    if (type === "number") next = alignedRight(next, index);
    if (type === "id") next = numberedColumn(next, index, options.renumberRepeatedIds === true);
  }
  return next;
}

export function columnCheckCount(table: DocumentTable, index: number): { checked: number; total: number } {
  let checked = 0;
  let total = 0;
  mapColumnCells(table, index, (content) => {
    const state = cellChecked(content);
    if (state !== null) total += 1;
    if (state) checked += 1;
    return content;
  });
  return { checked, total };
}

export function columnSum(table: DocumentTable, index: number): number | null {
  let sum = 0;
  let any = false;
  mapColumnCells(table, index, (content) => {
    const value = parseCellNumber(documentInlineText(content));
    if (value !== null) {
      sum += value;
      any = true;
    }
    return content;
  });
  return any ? Math.round(sum * 1e6) / 1e6 : null;
}

function mentionsAsNames(content: DocumentInline[]): DocumentInline[] {
  return content.map((inline) =>
    inline.type === "mention" ? { type: "text" as const, text: inline.props.name, styles: {} } : inline,
  );
}

function withCellContent(cell: TableCell, content: DocumentInline[]): TableCell {
  return Array.isArray(cell) ? content : { ...cell, content };
}

export function mapColumnCells(
  table: DocumentTable,
  index: number,
  map: (content: DocumentInline[]) => DocumentInline[],
): DocumentTable {
  const headerRows = table.headerRows ?? 0;
  return {
    ...table,
    rows: table.rows.map((row, rowIndex) =>
      rowIndex < headerRows || !row.cells[index]
        ? row
        : {
            ...row,
            cells: row.cells.map((cell, cellIndex) =>
              cellIndex === index ? withCellContent(cell, map(documentCellContent(cell))) : cell,
            ),
          },
    ),
  };
}

function withColumn(table: DocumentTable, index: number, column: DocumentColumn): DocumentTable {
  const width = Math.max(tableWidth(table), index + 1);
  const columns = Array.from({ length: width }, (_, at) => table.columns?.[at] ?? { type: "text" });
  columns[index] = { ...column, header: columnHeader(table, index) };
  return { ...table, columns };
}

export function newOptionId(taken: ReadonlySet<string>): string {
  for (;;) {
    const id = globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 10);
    if (!taken.has(id)) return id;
  }
}

export const rowIdShape = /^[a-z0-9]{6,24}$/;

function rowSignature(row: DocumentTable["rows"][number]): string {
  return row.cells.map((cell) => documentInlineText(documentCellContent(cell)).trim()).join("\u0000");
}

export function positionalRowId(index: number): string {
  return `r${String(index).padStart(5, "0")}`;
}

function alignedRowIds(table: DocumentTable): string[] {
  const ids = table.rowIds;
  const aligned =
    ids?.length === table.rows.length && new Set(ids).size === ids.length && ids.every((id) => rowIdShape.test(id));
  return aligned ? ids : table.rows.map((_, index) => positionalRowId(index));
}

export function carryRowIds(before: DocumentTable | undefined, after: DocumentTable): DocumentTable {
  const origin = before ?? after;
  const known = alignedRowIds(origin);
  const previous = origin.rows.map(rowSignature);
  const used = new Set<number>();
  const placed: (string | undefined)[] = after.rows.map((row, index) => {
    const signature = rowSignature(row);
    const match =
      previous[index] === signature && !used.has(index)
        ? index
        : previous.findIndex((candidate, at) => !used.has(at) && candidate === signature);
    if (match < 0) return undefined;
    used.add(match);
    return known[match];
  });
  const taken = new Set(placed.filter((id): id is string => id !== undefined));
  const rowIds = placed.map((id, index) => {
    if (id) return id;
    const inPlace = used.has(index) ? undefined : known[index];
    if (inPlace && !taken.has(inPlace)) {
      used.add(index);
      taken.add(inPlace);
      return inPlace;
    }
    const fresh = newOptionId(taken);
    taken.add(fresh);
    return fresh;
  });
  return { ...after, rowIds };
}

export function sameRowIds(left: DocumentTable["rowIds"], right: DocumentTable["rowIds"]): boolean {
  return (left ?? []).join(",") === (right ?? []).join(",");
}

export function rowIdAt(table: DocumentTable, row: number): string | null {
  return alignedRowIds(table)[row] ?? null;
}

export function rowIndexOf(table: DocumentTable, rowId: string): number {
  return alignedRowIds(table).indexOf(rowId);
}

export function nextOptionColor(options: readonly DocumentColumnOption[]): DocumentOptionColor {
  const used = new Set(options.map((option) => option.color));
  return autoOptionColors.find((color) => !used.has(color)) ?? autoOptionColors[options.length % 8] ?? "gray";
}

export function retypeColumn(table: DocumentTable, index: number, type: DocumentColumnType): DocumentTable {
  const current = columnTypeOf(table, index);
  if (current === type) return table;
  let next = table;
  if (current === "option") next = mapColumnCells(next, index, withoutOptionStyle);
  if (current === "person") next = mapColumnCells(next, index, mentionsAsNames);
  if (current === "checkbox") {
    next = mapColumnCells(next, index, (content) => (cellChecked(content) === false ? [] : content));
  }
  next = mapColumnCells(next, index, (content) => withoutStyles(content, valueStyleKeys));
  if (type === "id") return normalizeTypedTable(withColumn(next, index, { type }), { renumberRepeatedIds: true });
  if (type !== "option") return normalizeTypedTable(withColumn(next, index, { type }));
  const options: DocumentColumnOption[] = [];
  const byLabel = new Map<string, DocumentColumnOption>();
  next = mapColumnCells(next, index, (content) => {
    const label = documentInlineText(content).trim().slice(0, maxColumnOptionLabel).trim();
    if (!label) return [];
    let option = byLabel.get(label.toLowerCase());
    if (!option) {
      if (options.length >= maxColumnOptions) return content;
      option = { id: newOptionId(new Set(options.map((known) => known.id))), label, color: nextOptionColor(options) };
      options.push(option);
      byLabel.set(label.toLowerCase(), option);
    }
    return optionCell(option);
  });
  return withColumn(next, index, { type: "option", options });
}

export function setColumnOptions(table: DocumentTable, index: number, options: DocumentColumnOption[]): DocumentTable {
  const byId = new Map(options.map((option) => [option.id, option]));
  const next = mapColumnCells(table, index, (content) => {
    const id = cellOptionId(content);
    if (!id) return content;
    const option = byId.get(id);
    return option ? optionCell(option) : [];
  });
  return withColumn(next, index, { type: "option", options });
}

export function columnOptionUse(table: DocumentTable, index: number): Map<string, number> {
  const use = new Map<string, number>();
  const headerRows = table.headerRows ?? 0;
  table.rows.forEach((row, rowIndex) => {
    const cell = row.cells[index];
    if (rowIndex < headerRows || !cell) return;
    const id = cellOptionId(documentCellContent(cell));
    if (id) use.set(id, (use.get(id) ?? 0) + 1);
  });
  return use;
}

export function alignColumns(table: DocumentTable): DocumentTable {
  const known = table.columns;
  if (!known?.length) return table;
  const width = tableWidth(table);
  const headers = Array.from({ length: width }, (_, index) => columnHeader(table, index));
  const unused = new Set(known.keys());
  const placed: (DocumentColumn | undefined)[] = headers.map((header) => {
    if (!header) return undefined;
    const match = known.findIndex(
      (column, at) => unused.has(at) && typeof column.header === "string" && column.header === header,
    );
    if (match < 0) return undefined;
    unused.delete(match);
    return known[match];
  });
  const columns = headers.map((header, index) => {
    const column = placed[index] ??
      (width === known.length && unused.has(index) ? known[index] : undefined) ?? { type: "text" };
    return { ...column, header };
  });
  return { ...table, columns };
}

export function sameColumns(left: DocumentTable["columns"], right: DocumentTable["columns"]): boolean {
  return JSON.stringify(left ?? []) === JSON.stringify(right ?? []);
}

export function hasTypedColumns(table: DocumentTable): boolean {
  return (table.columns ?? []).some((_, index) => columnTypeOf(table, index) !== "text");
}

export function matchOptionCells(table: DocumentTable): {
  table: DocumentTable;
  unknown: { column: string; label: string; options: string[] }[];
} {
  const unknown: { column: string; label: string; options: string[] }[] = [];
  let next = table;
  for (let index = 0; index < tableWidth(table); index += 1) {
    const options = columnOptions(table, index);
    if (columnTypeOf(table, index) !== "option") continue;
    const byLabel = new Map(options.toReversed().map((option) => [option.label.toLowerCase(), option]));
    next = mapColumnCells(next, index, (content) => {
      const id = cellOptionId(content);
      if (id) return options.some((option) => option.id === id) ? content : withoutOptionStyle(content);
      const label = documentInlineText(content).trim();
      if (!label) return [];
      const option = byLabel.get(label.toLowerCase());
      if (option) return optionCell(option);
      unknown.push({ column: columnName(table, index), label, options: options.map((known) => known.label) });
      return content;
    });
  }
  return { table: next, unknown };
}
