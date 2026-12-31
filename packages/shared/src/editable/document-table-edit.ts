import { z } from "zod";
import { polenFileIdOf } from "../file-links.ts";
import type { documentColumnTypes } from "./document-table.ts";
import {
  alignColumns,
  carryRowIds,
  checkCell,
  dateCell,
  imageCell,
  normalizeTypedTable,
  parseCellCheck,
  parseCellDate,
  parseCellNumber,
  columnHeader,
  columnName,
  columnOptions,
  columnTypeOf,
  hasTypedColumns,
  mapColumnCells,
  matchOptionCells,
  newOptionId,
  rowIdShape,
  nextOptionColor,
  optionCell,
  retypeColumn,
  rowIdAt,
  setColumnOptions,
  tableWidth,
} from "./document-table.ts";
import {
  documentInlineText,
  isDocumentTable,
  isSafeDocumentLink,
  documentOptionColors,
  maxColumnOptionLabel,
  maxColumnOptions,
  type DocumentBlock,
  type DocumentColumnOption,
  type DocumentInline,
  type DocumentTable,
} from "./document.ts";
import { pendingMentionId } from "./markdown-to-blocks.ts";

export const ColumnRef = z
  .union([z.number().int().min(1).max(100), z.string().trim().min(1).max(200)])
  .describe("The column: its header text, or its number counting from 1 on the left.");

export type UnknownOption = { column: string; label: string; options: string[] };

type TableResult = { ok: true; table: DocumentTable } | { ok: false; message: string };

function headerKey(table: DocumentTable): string | null {
  if (!table.headerRows) return null;
  const headers = Array.from({ length: tableWidth(table) }, (_, index) => columnHeader(table, index).toLowerCase());
  return headers.some(Boolean) ? headers.join("\u0000") : null;
}

function mapTables(
  blocks: DocumentBlock[],
  map: (table: DocumentTable, block: DocumentBlock) => DocumentTable,
): DocumentBlock[] {
  return blocks.map((block) => {
    const next = isDocumentTable(block.content) ? { ...block, content: map(block.content, block) } : block;
    return next.children?.length ? { ...next, children: mapTables(next.children, map) } : next;
  });
}

function knownTables(
  blocks: DocumentBlock[],
  include: (table: DocumentTable) => boolean,
): {
  byId: Map<string, DocumentTable>;
  byHeader: Map<string, DocumentTable>;
} {
  const byId = new Map<string, DocumentTable>();
  const byHeader = new Map<string, DocumentTable>();
  mapTables(blocks, (table, block) => {
    if (!include(table)) return table;
    byId.set(block.id, table);
    const key = headerKey(table);
    if (key && !byHeader.has(key)) byHeader.set(key, table);
    return table;
  });
  return { byId, byHeader };
}

export function carryTableColumns(before: DocumentBlock[], after: DocumentBlock[]): DocumentBlock[] {
  const known = knownTables(before, hasTypedColumns);
  return mapTables(after, (table, block) => {
    if (table.columns) return alignColumns(table);
    const key = headerKey(table);
    const source = known.byId.get(block.id) ?? (key ? known.byHeader.get(key) : undefined);
    return source?.columns ? alignColumns({ ...table, columns: source.columns }) : table;
  });
}

export function carryTableRows(before: DocumentBlock[], after: DocumentBlock[]): DocumentBlock[] {
  const known = knownTables(before, () => true);
  return mapTables(after, (table, block) => {
    const key = headerKey(table);
    const source = known.byId.get(block.id) ?? (key ? known.byHeader.get(key) : undefined);
    if (source && ownRowIds(source) && ownRowIds(table)) return table;
    return carryRowIds(source ?? table, table);
  });
}

function personName(content: DocumentInline[]): string {
  return documentInlineText(content)
    .trim()
    .replace(/^@\[(.*)\]$/s, "$1")
    .replace(/^@/, "")
    .trim();
}

function personCell(content: DocumentInline[]): DocumentInline[] {
  const seen = new Set<string>();
  const people: DocumentInline[] = [];
  for (const inline of content) {
    if (inline.type !== "mention") continue;
    const key =
      inline.props.personId === pendingMentionId ? `name:${inline.props.name.toLowerCase()}` : inline.props.personId;
    if (seen.has(key)) continue;
    seen.add(key);
    people.push({ ...inline, props: { ...inline.props, variant: "person" } });
  }
  if (people.length > 0) return people;
  const name = personName(content).slice(0, 200);
  return name ? [{ type: "mention", props: { personId: pendingMentionId, name } }] : [];
}

function personColumns(table: DocumentTable, map: (content: DocumentInline[]) => DocumentInline[]): DocumentTable {
  let next = table;
  for (let index = 0; index < tableWidth(table); index += 1) {
    if (columnTypeOf(table, index) === "person") next = mapColumnCells(next, index, map);
  }
  return next;
}

function tablesById(blocks: DocumentBlock[]): Map<string, string> {
  const tables = new Map<string, string>();
  mapTables(blocks, (table, block) => {
    tables.set(block.id, JSON.stringify(table));
    return table;
  });
  return tables;
}

export function settleTypedCells(
  before: DocumentBlock[],
  blocks: DocumentBlock[],
): { blocks: DocumentBlock[]; unknown: UnknownOption[] } {
  const unknown: UnknownOption[] = [];
  const untouched = tablesById(before);
  const settled = mapTables(blocks, (table, block) => {
    if (!hasTypedColumns(table) || untouched.get(block.id) === JSON.stringify(table)) return table;
    const matched = matchOptionCells(normalizeTypedTable(table, { renumberRepeatedIds: true }));
    unknown.push(...matched.unknown);
    return personColumns(matched.table, personCell);
  });
  return { blocks: settled, unknown };
}

function withWrittenOptions(table: DocumentTable): DocumentTable {
  let next = table;
  for (let index = 0; index < tableWidth(table); index += 1) {
    if (columnTypeOf(table, index) !== "option") continue;
    const options = [...columnOptions(table, index)];
    const known = options.length;
    mapColumnCells(table, index, (content) => {
      const label = documentInlineText(content).trim();
      const listed = options.some((option) => option.label.toLowerCase() === label.toLowerCase());
      if (!label || listed || label.length > maxColumnOptionLabel || options.length >= maxColumnOptions) return content;
      const id = newOptionId(new Set(options.map((option) => option.id)));
      options.push({ id, label, color: nextOptionColor(options) });
      return content;
    });
    if (options.length === known) continue;
    next = { ...next, columns: next.columns?.map((column, at) => (at === index ? { ...column, options } : column)) };
  }
  return next;
}

export function settleTables(
  before: DocumentBlock[],
  after: DocumentBlock[],
  { addOptions = false }: { addOptions?: boolean } = {},
): { blocks: DocumentBlock[]; unknown: UnknownOption[] } {
  const carried = carryTableColumns(before, after);
  const settled = settleTypedCells(before, addOptions ? mapTables(carried, withWrittenOptions) : carried);
  return { blocks: carryTableRows(before, settled.blocks), unknown: settled.unknown };
}

export function markPersonCells(blocks: DocumentBlock[]): DocumentBlock[] {
  return mapTables(blocks, (table) =>
    hasTypedColumns(table)
      ? personColumns(table, (content) =>
          content.map((inline) =>
            inline.type === "mention" ? { ...inline, props: { ...inline.props, variant: "person" } } : inline,
          ),
        )
      : table,
  );
}

export function unknownOptionsNote(unknown: UnknownOption[]): string {
  if (unknown.length === 0) return "";
  const lines = unknown
    .slice(0, 10)
    .map(
      ({ column, label, options }) =>
        `"${label}" is not an option of ${column} (options: ${options.length ? options.join(", ") : "none"})`,
    );
  return ` ${lines.join("; ")}. Those cells kept the text as plain text; use one of the options, or add the option with set_column.`;
}

export function resolveColumn(
  table: DocumentTable,
  ref: z.infer<typeof ColumnRef>,
): { ok: true; index: number } | { ok: false; message: string } {
  const width = tableWidth(table);
  if (typeof ref === "number") {
    return ref <= width ? { ok: true, index: ref - 1 } : { ok: false, message: `the table has ${width} columns.` };
  }
  const wanted = ref.toLowerCase();
  const matches = Array.from({ length: width }, (_, index) => index).filter(
    (index) => columnHeader(table, index).toLowerCase() === wanted,
  );
  const [only, ...others] = matches;
  if (only !== undefined && others.length === 0) return { ok: true, index: only };
  const headers = Array.from({ length: width }, (_, index) => columnName(table, index)).join(", ");
  return {
    ok: false,
    message:
      only === undefined
        ? `the table has no column "${ref}". Its columns are: ${headers}.`
        : `more than one column is called "${ref}"; use its number.`,
  };
}

export const ColumnOptionInput = z.union([
  z.string().trim().min(1).max(maxColumnOptionLabel),
  z
    .object({
      name: z.string().trim().min(1).max(maxColumnOptionLabel),
      color: z.enum(documentOptionColors).optional(),
      renamedFrom: z
        .string()
        .trim()
        .min(1)
        .max(maxColumnOptionLabel)
        .optional()
        .describe("The option's current name, to rename it and keep its cells."),
    })
    .strict(),
]);
export type ColumnOptionInput = z.infer<typeof ColumnOptionInput>;

export function setColumn(
  table: DocumentTable,
  index: number,
  type: (typeof documentColumnTypes)[number],
  inputs: ColumnOptionInput[] | undefined,
): TableResult {
  const retyped = retypeColumn(table, index, type);
  if (type !== "option" || !inputs) {
    if (inputs && type !== "option") return { ok: false, message: "only an option column has options." };
    return { ok: true, table: retyped };
  }
  const current = columnOptions(retyped, index);
  const options: DocumentColumnOption[] = [];
  const seen = new Set<string>();
  for (const input of inputs) {
    const wanted = typeof input === "string" ? { name: input } : input;
    const label = wanted.name.trim().slice(0, maxColumnOptionLabel);
    if (!label || seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase());
    const from = ("renamedFrom" in wanted ? wanted.renamedFrom : undefined) ?? label;
    const known = current.find((option) => option.label.toLowerCase() === from.toLowerCase());
    const color = "color" in wanted ? wanted.color : undefined;
    options.push(
      known
        ? { ...known, label, ...(color ? { color } : {}) }
        : {
            id: newOptionId(new Set([...current, ...options].map((option) => option.id))),
            label,
            color: color ?? nextOptionColor(options),
          },
    );
  }
  return { ok: true, table: setColumnOptions(retyped, index, options.slice(0, maxColumnOptions)) };
}

function hasMergedCells(table: DocumentTable): boolean {
  return table.rows.some((row) =>
    row.cells.some(
      (cell) => !Array.isArray(cell) && (Number(cell.props?.colspan ?? 1) > 1 || Number(cell.props?.rowspan ?? 1) > 1),
    ),
  );
}

const mergedRefusal = "the table has merged cells; split them with split_cells before changing its columns.";

function emptyCell(): DocumentTable["rows"][number]["cells"][number] {
  return { type: "tableCell", content: [] };
}

function spliced<Item>(list: readonly Item[], at: number, remove: number, ...items: Item[]): Item[] {
  const copy = [...list];
  copy.splice(at, remove, ...items);
  return copy;
}

function fullColumns(table: DocumentTable): NonNullable<DocumentTable["columns"]> {
  return Array.from({ length: tableWidth(table) }, (_, index) => ({
    type: "text",
    ...table.columns?.[index],
    header: columnHeader(table, index),
  }));
}

function fullWidths(table: DocumentTable): (number | null)[] {
  return Array.from({ length: tableWidth(table) }, (_, index) => table.columnWidths?.[index] ?? null);
}

export function insertColumn(
  table: DocumentTable,
  at: number,
  name: string,
  parseInline: (markdown: string) => DocumentInline[],
): TableResult {
  if (hasMergedCells(table)) return { ok: false, message: mergedRefusal };
  const width = tableWidth(table);
  if (width >= 100) return { ok: false, message: "a table has at most 100 columns." };
  const header = table.headerRows ?? 0;
  const rows = table.rows.map((row, index) => ({
    ...row,
    cells: spliced(
      row.cells,
      at,
      0,
      index < header && name ? { type: "tableCell" as const, content: parseInline(name) } : emptyCell(),
    ),
  }));
  const columns = table.columns ? spliced(fullColumns(table), at, 0, { type: "text", header: name }) : undefined;
  const widths = table.columnWidths ? spliced(fullWidths(table), at, 0, null) : undefined;
  return {
    ok: true,
    table: { ...table, rows, ...(columns ? { columns } : {}), ...(widths ? { columnWidths: widths } : {}) },
  };
}

export function deleteColumn(table: DocumentTable, index: number): TableResult {
  if (hasMergedCells(table)) return { ok: false, message: mergedRefusal };
  if (tableWidth(table) <= 1) return { ok: false, message: "a table keeps at least one column." };
  const rows = table.rows.map((row) => ({ ...row, cells: spliced(row.cells, index, 1) }));
  const columns = table.columns ? spliced(fullColumns(table), index, 1) : undefined;
  const widths = table.columnWidths ? spliced(fullWidths(table), index, 1) : undefined;
  return {
    ok: true,
    table: { ...table, rows, ...(columns ? { columns } : {}), ...(widths ? { columnWidths: widths } : {}) },
  };
}

function moved<Item>(list: readonly Item[], from: number, to: number): Item[] {
  const copy = [...list];
  const [item] = copy.splice(from, 1);
  if (item === undefined) return copy;
  copy.splice(to, 0, item);
  return copy;
}

export function moveColumn(table: DocumentTable, index: number, after: number): TableResult {
  if (hasMergedCells(table)) return { ok: false, message: mergedRefusal };
  const to = after > index ? after - 1 : after;
  if (to === index) return { ok: true, table };
  const width = tableWidth(table);
  const rows = table.rows.map((row) => ({
    ...row,
    cells: moved(
      Array.from({ length: width }, (_, at) => row.cells[at] ?? emptyCell()),
      index,
      to,
    ),
  }));
  const columns = table.columns ? moved(fullColumns(table), index, to) : undefined;
  const widths = table.columnWidths ? moved(fullWidths(table), index, to) : undefined;
  return {
    ok: true,
    table: { ...table, rows, ...(columns ? { columns } : {}), ...(widths ? { columnWidths: widths } : {}) },
  };
}

export function renameColumn(
  table: DocumentTable,
  index: number,
  name: string,
  parseInline: (markdown: string) => DocumentInline[],
): TableResult {
  if (!table.headerRows) return { ok: false, message: "the table has no header row to name its columns." };
  const rows = table.rows.map((row, at) =>
    at === 0
      ? {
          ...row,
          cells: row.cells.map((cell, column) =>
            column === index
              ? !Array.isArray(cell)
                ? { ...cell, content: parseInline(name) }
                : { type: "tableCell" as const, content: parseInline(name) }
              : cell,
          ),
        }
      : row,
  );
  const columns = table.columns
    ? fullColumns(table).map((column, at) => (at === index ? { ...column, header: name } : column))
    : undefined;
  return { ok: true, table: { ...table, rows, ...(columns ? { columns } : {}) } };
}

export function setColumnWidth(table: DocumentTable, index: number, width: number | null): TableResult {
  return {
    ok: true,
    table: { ...table, columnWidths: fullWidths(table).map((known, at) => (at === index ? width : known)) },
  };
}

export function setTableHeaders(
  table: DocumentTable,
  headers: { headerRow?: boolean | undefined; headerColumn?: boolean | undefined },
): TableResult {
  if (headers.headerRow === false && hasTypedColumns(table)) {
    return { ok: false, message: "a table with typed columns keeps its header row." };
  }
  return {
    ok: true,
    table: {
      ...table,
      ...(headers.headerRow !== undefined ? { headerRows: headers.headerRow ? 1 : 0 } : {}),
      ...(headers.headerColumn !== undefined ? { headerCols: headers.headerColumn ? 1 : 0 } : {}),
    },
  };
}

export function moveRows(table: DocumentTable, rows: readonly number[], after: number): TableResult {
  const header = table.headerRows ?? 0;
  const body = bodyRowCount(table);
  const missing = rows.find((row) => row > body);
  if (missing !== undefined) {
    return { ok: false, message: `there is no row ${missing}; the table has ${body} rows under its header.` };
  }
  if (after > body) return { ok: false, message: `the table has ${body} rows under its header.` };
  const picked = [...new Set(rows)].sort((left, right) => left - right).map((row) => header + row - 1);
  const pickedSet = new Set(picked);
  const ids = ownRowIds(table) ?? alignedIds(table);
  const order = table.rows.map((_, index) => index).filter((index) => !pickedSet.has(index));
  const anchor = after === 0 ? header - 1 : header + after - 1;
  if (pickedSet.has(anchor)) return { ok: false, message: "rows cannot move after one of themselves." };
  const at = order.indexOf(anchor) + 1;
  order.splice(at, 0, ...picked);
  return {
    ok: true,
    table: {
      ...table,
      rows: order.map((index) => table.rows[index] ?? { cells: [] }),
      rowIds: order.map((index) => ids[index] ?? ""),
    },
  };
}

function alignedIds(table: DocumentTable): string[] {
  const taken = new Set<string>();
  return table.rows.map((_, index) => {
    const id = rowIdAt(table, index) ?? newOptionId(taken);
    taken.add(id);
    return id;
  });
}

export function setCell(
  table: DocumentTable,
  row: number,
  index: number,
  value: string,
  parseInline: (markdown: string) => DocumentInline[],
): TableResult {
  const at = (table.headerRows ?? 0) + row - 1;
  const bodyRows = table.rows.length - (table.headerRows ?? 0);
  if (at >= table.rows.length) return { ok: false, message: `the table has ${bodyRows} rows under its header.` };
  const type = columnTypeOf(table, index);
  if (type === "id") {
    return { ok: false, message: `${columnName(table, index)} is an ID column: it numbers each row by itself.` };
  }
  const wanted = value.trim();
  let content: DocumentInline[] = [];
  if (wanted && type === "option") {
    const options = columnOptions(table, index);
    const option = options.find((known) => known.label.toLowerCase() === wanted.toLowerCase());
    if (!option) {
      return {
        ok: false,
        message: `"${wanted}" is not an option of ${columnName(table, index)}. Its options are: ${options.map((known) => known.label).join(", ") || "none"}. Add it with set_column first.`,
      };
    }
    content = optionCell(option);
  } else if (wanted && type === "person") {
    content = personCell(parseInline(wanted));
  } else if (type === "checkbox") {
    const checked = parseCellCheck(wanted);
    if (checked === null) return { ok: false, message: `a checkbox cell takes "yes" or "no", not "${wanted}".` };
    content = checkCell(checked);
  } else if (wanted && type === "date") {
    const date = parseCellDate(wanted);
    if (!date) return { ok: false, message: `a date cell takes a date as YYYY-MM-DD, not "${wanted}".` };
    content = dateCell(date);
  } else if (wanted && type === "number") {
    if (parseCellNumber(wanted) === null)
      return { ok: false, message: `a number cell takes a number, not "${wanted}".` };
    content = [{ type: "text", text: wanted, styles: {} }];
  } else if (wanted && type === "image") {
    const image = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(wanted);
    const fileId = polenFileIdOf(image ? (image[2] ?? "") : wanted);
    if (!fileId) {
      return {
        ok: false,
        message: `an image cell takes ![caption](moss-file:file_...) with the id of a file the document can show, not "${wanted}".`,
      };
    }
    content = imageCell(fileId, image?.[1] ?? "");
  } else if (wanted && type === "link") {
    const parsed = parseInline(wanted);
    if (parsed.some((inline) => inline.type === "link")) content = parsed;
    else if (isSafeDocumentLink(wanted))
      content = [{ type: "link", href: wanted, content: [{ type: "text", text: wanted, styles: {} }] }];
    else return { ok: false, message: `a link cell takes [title](https://...) or an address, not "${wanted}".` };
  } else if (wanted) {
    content = parseInline(value);
  }
  return {
    ok: true,
    table: {
      ...table,
      rows: table.rows.map((tableRow, rowIndex) =>
        rowIndex !== at
          ? tableRow
          : {
              ...tableRow,
              cells: Array.from({ length: Math.max(tableRow.cells.length, index + 1) }, (_, cellIndex) => {
                const cell = tableRow.cells[cellIndex];
                if (cellIndex !== index) return cell ?? { type: "tableCell" as const, content: [] };
                return cell && !Array.isArray(cell) ? { ...cell, content } : { type: "tableCell" as const, content };
              }),
            },
      ),
    },
  };
}

function bodyRowCount(table: DocumentTable): number {
  return table.rows.length - (table.headerRows ?? 0);
}

function emptyRowLike(table: DocumentTable): DocumentTable["rows"][number] {
  const template = table.rows.at(-1);
  return {
    cells: Array.from({ length: tableWidth(table) }, (_, index) => {
      const cell = template?.cells[index];
      return cell && !Array.isArray(cell)
        ? { type: "tableCell" as const, ...(cell.props ? { props: { ...cell.props } } : {}), content: [] }
        : { type: "tableCell" as const, content: [] };
    }),
  };
}

function ownRowIds(table: DocumentTable): string[] | null {
  const ids = table.rowIds;
  const own =
    ids !== undefined &&
    ids.length === table.rows.length &&
    new Set(ids).size === ids.length &&
    ids.every((id) => rowIdShape.test(id));
  return own ? ids : null;
}

export function insertRows(
  table: DocumentTable,
  after: number | undefined,
  values: readonly (readonly string[])[],
  parseInline: (markdown: string) => DocumentInline[],
): TableResult {
  const header = table.headerRows ?? 0;
  const body = bodyRowCount(table);
  const position = after ?? body;
  if (position > body) return { ok: false, message: `the table has ${body} rows under its header.` };
  const width = tableWidth(table);
  const tooWide = values.findIndex((row) => row.length > width);
  if (tooWide >= 0) {
    return {
      ok: false,
      message: `new row ${tooWide + 1} has ${values[tooWide]?.length ?? 0} cells, and the table has ${width} columns.`,
    };
  }
  const { rowIds: _rowIds, ...shape } = table;
  let added: DocumentTable = {
    ...shape,
    rows: [...table.rows.slice(0, header), ...values.map(() => emptyRowLike(table))],
  };
  for (const [offset, row] of values.entries()) {
    for (const [column, value] of row.entries()) {
      if (!value.trim()) continue;
      const written = setCell(added, offset + 1, column, value, parseInline);
      if (!written.ok) return { ok: false, message: `new row ${offset + 1}, column ${column + 1}: ${written.message}` };
      added = written.table;
    }
  }
  const at = header + position;
  const ids = ownRowIds(table);
  const taken = new Set(ids ?? []);
  const freshIds = values.map(() => {
    const id = newOptionId(taken);
    taken.add(id);
    return id;
  });
  return {
    ok: true,
    table: {
      ...table,
      rows: [...table.rows.slice(0, at), ...added.rows.slice(header), ...table.rows.slice(at)],
      ...(ids ? { rowIds: [...ids.slice(0, at), ...freshIds, ...ids.slice(at)] } : {}),
    },
  };
}

export function deleteRows(table: DocumentTable, rows: readonly number[]): TableResult {
  const header = table.headerRows ?? 0;
  const body = bodyRowCount(table);
  const missing = rows.find((row) => row > body);
  if (missing !== undefined)
    return { ok: false, message: `there is no row ${missing}; the table has ${body} rows under its header.` };
  const gone = new Set(rows.map((row) => header + row - 1));
  if (table.rows.length - gone.size < 1) return { ok: false, message: "a table keeps at least one row." };
  const ids = ownRowIds(table);
  return {
    ok: true,
    table: {
      ...table,
      rows: table.rows.filter((_, index) => !gone.has(index)),
      ...(ids ? { rowIds: ids.filter((_, index) => !gone.has(index)) } : {}),
    },
  };
}

export function columnsLine(table: DocumentTable): string | null {
  if (!hasTypedColumns(table)) return null;
  const parts = Array.from({ length: tableWidth(table) }, (_, index) => {
    const type = columnTypeOf(table, index);
    const options = columnOptions(table, index).map((option) => option.label);
    const detail = type === "option" ? `option: ${options.join(", ") || "no options yet"}` : type;
    return `${index + 1} ${columnName(table, index)} (${detail})`;
  });
  return `Columns: ${parts.join(" · ")}`;
}
