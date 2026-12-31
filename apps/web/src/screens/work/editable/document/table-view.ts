import { z } from "zod";
import {
  cellChecked,
  cellDate,
  cellImage,
  cellOptionId,
  columnName,
  columnOptions,
  columnTypeOf,
  documentCellContent,
  documentInlineText,
  parseCellDate,
  parseCellNumber,
  tableWidth,
  type DocumentColumnOption,
  type DocumentColumnType,
  type DocumentInline,
  type DocumentTable,
} from "@polen/shared";

export const filterOperators = [
  "is",
  "isNot",
  "contains",
  "notContains",
  "before",
  "after",
  "greater",
  "less",
  "empty",
  "notEmpty",
] as const;
export type FilterOperator = (typeof filterOperators)[number];

const operatorsByType: Record<DocumentColumnType, readonly FilterOperator[]> = {
  text: ["contains", "notContains", "empty", "notEmpty"],
  link: ["contains", "notContains", "empty", "notEmpty"],
  option: ["is", "isNot", "empty", "notEmpty"],
  person: ["is", "isNot", "empty", "notEmpty"],
  checkbox: ["is"],
  date: ["is", "before", "after", "empty", "notEmpty"],
  number: ["is", "greater", "less", "empty", "notEmpty"],
  image: ["empty", "notEmpty"],
  id: ["is", "greater", "less"],
};

export function operatorsFor(type: DocumentColumnType): readonly FilterOperator[] {
  return operatorsByType[type];
}

export function operatorNeedsValue(operator: FilterOperator): boolean {
  return operator !== "empty" && operator !== "notEmpty";
}

export const FilterCondition = z
  .object({
    column: z.number().int().min(0).max(99),
    columnName: z.string().max(200),
    operator: z.enum(filterOperators),
    value: z.string().max(500),
  })
  .strict();
export type FilterCondition = z.infer<typeof FilterCondition>;

export const GroupBy = z
  .object({
    column: z.number().int().min(0).max(99),
    columnName: z.string().max(200),
  })
  .strict();
export type GroupBy = z.infer<typeof GroupBy>;

export const TableView = z
  .object({
    conditions: z.array(FilterCondition).max(20),
    onlyMine: z.boolean(),
    groupBy: GroupBy.nullable().default(null),
    collapsed: z.array(z.string().max(30)).max(60).default([]),
  })
  .strict();
export type TableView = z.infer<typeof TableView>;

const DocumentView = z.record(z.string().max(100), TableView);
export type DocumentView = z.infer<typeof DocumentView>;

export const emptyTableView: TableView = { conditions: [], onlyMine: false, groupBy: null, collapsed: [] };

export function isActiveCondition(condition: FilterCondition): boolean {
  return !operatorNeedsValue(condition.operator) || condition.value.trim() !== "";
}

export function isFiltering(view: TableView): boolean {
  return view.onlyMine || view.conditions.some(isActiveCondition);
}

export function documentViewKey(personId: string | null, artifactId: string): string {
  return `polen.document.view.${personId ?? "local"}.${artifactId}`;
}

export function parseDocumentView(raw: string | null): DocumentView {
  if (!raw) return {};
  try {
    const parsed = DocumentView.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

export function storedDocumentView(view: DocumentView): string | null {
  const kept = Object.fromEntries(
    Object.entries(view).filter(([, table]) => isFiltering(table) || table.groupBy !== null),
  );
  return Object.keys(kept).length > 0 ? JSON.stringify(kept) : null;
}

export function defaultCondition(table: DocumentTable, column: number): FilterCondition {
  const type = columnTypeOf(table, column);
  const operator = operatorsFor(type)[0] ?? "contains";
  return { column, columnName: columnName(table, column), operator, value: type === "checkbox" ? "no" : "" };
}

export function liveConditions(table: DocumentTable, view: TableView): FilterCondition[] {
  return view.conditions.filter(
    (condition) =>
      condition.column < tableWidth(table) &&
      columnName(table, condition.column) === condition.columnName &&
      operatorsFor(columnTypeOf(table, condition.column)).includes(condition.operator),
  );
}

function cellContent(table: DocumentTable, row: number, column: number): DocumentInline[] {
  const cell = table.rows[row]?.cells[column];
  return cell ? documentCellContent(cell) : [];
}

function mentionedPeople(content: DocumentInline[]): string[] {
  return content.flatMap((inline) => (inline.type === "mention" ? [inline.props.personId] : []));
}

function hasValue(type: DocumentColumnType, content: DocumentInline[]): boolean {
  if (type === "option") return cellOptionId(content) !== null;
  if (type === "person") return mentionedPeople(content).length > 0;
  if (type === "date") return cellDate(content) !== null;
  if (type === "checkbox") return cellChecked(content) === true;
  if (type === "image") return cellImage(content) !== null;
  return documentInlineText(content).trim() !== "";
}

function comparable(type: DocumentColumnType, content: DocumentInline[]): string | number | null {
  if (type === "date") return cellDate(content);
  if (type === "number" || type === "id") return parseCellNumber(documentInlineText(content));
  return null;
}

function wanted(type: DocumentColumnType, value: string): string | number | null {
  if (type === "date") return parseCellDate(value);
  if (type === "number" || type === "id") return parseCellNumber(value);
  return null;
}

export function conditionMatches(table: DocumentTable, row: number, condition: FilterCondition): boolean {
  const type = columnTypeOf(table, condition.column);
  const content = cellContent(table, row, condition.column);
  const { operator, value } = condition;
  if (operator === "empty") return !hasValue(type, content);
  if (operator === "notEmpty") return hasValue(type, content);
  if (type === "checkbox") return (cellChecked(content) === true) === (value === "yes");
  if (type === "option") {
    if (!value) return true;
    const same = cellOptionId(content) === value;
    return operator === "isNot" ? !same : same;
  }
  if (type === "person") {
    if (!value) return true;
    const same = mentionedPeople(content).includes(value);
    return operator === "isNot" ? !same : same;
  }
  if (type === "date" || type === "number" || type === "id") {
    const target = wanted(type, value);
    if (target === null) return true;
    const actual = comparable(type, content);
    if (actual === null) return false;
    if (operator === "before" || operator === "less") return actual < target;
    if (operator === "after" || operator === "greater") return actual > target;
    return actual === target;
  }
  const needle = value.trim().toLowerCase();
  if (!needle) return true;
  const found = documentInlineText(content).toLowerCase().includes(needle);
  return operator === "notContains" ? !found : found;
}

export function rowMentions(table: DocumentTable, row: number, personId: string): boolean {
  return (table.rows[row]?.cells ?? []).some((cell) => mentionedPeople(documentCellContent(cell)).includes(personId));
}

export type TableRowsShown = { shown: number[]; hidden: number[]; total: number };

export function rowsShown(table: DocumentTable, view: TableView, me: string | null): TableRowsShown {
  const conditions = liveConditions(table, view);
  const shown: number[] = [];
  const hidden: number[] = [];
  for (let row = table.headerRows ?? 0; row < table.rows.length; row += 1) {
    const visible =
      conditions.every((condition) => conditionMatches(table, row, condition)) &&
      (!view.onlyMine || me === null || rowMentions(table, row, me));
    (visible ? shown : hidden).push(row);
  }
  return { shown, hidden, total: shown.length + hidden.length };
}

export function withRows(table: DocumentTable, rows: readonly number[]): DocumentTable {
  const keep = new Set(rows);
  const kept = (index: number) => index < (table.headerRows ?? 0) || keep.has(index);
  const rowIds =
    table.rowIds?.length === table.rows.length ? table.rowIds.filter((_, index) => kept(index)) : undefined;
  return { ...table, rows: table.rows.filter((_, index) => kept(index)), ...(rowIds ? { rowIds } : {}) };
}

function spans(cell: DocumentTable["rows"][number]["cells"][number]): boolean {
  if (Array.isArray(cell)) return false;
  const { colspan, rowspan } = cell.props ?? {};
  return (typeof colspan === "number" && colspan > 1) || (typeof rowspan === "number" && rowspan > 1);
}

export function hasMergedCells(table: DocumentTable): boolean {
  return table.rows.some((row) => row.cells.some(spans));
}

export function groupableColumns(table: DocumentTable): number[] {
  if (hasMergedCells(table)) return [];
  return Array.from({ length: tableWidth(table) }, (_, column) => column).filter(
    (column) => columnTypeOf(table, column) === "option",
  );
}

export function groupByColumn(table: DocumentTable, column: number): GroupBy {
  return { column, columnName: columnName(table, column) };
}

export function liveGroupBy(table: DocumentTable, view: TableView): GroupBy | null {
  const { groupBy } = view;
  if (!groupBy) return null;
  if (!groupableColumns(table).includes(groupBy.column)) return null;
  return columnName(table, groupBy.column) === groupBy.columnName ? groupBy : null;
}

export const emptyGroupKey = "none";

export type RowGroup = {
  key: string;
  option: DocumentColumnOption | null;
  shown: number[];
  collapsed: boolean;
};

export function rowGroups(
  table: DocumentTable,
  groupBy: GroupBy,
  shown: readonly number[],
  collapsed: readonly string[],
): RowGroup[] {
  const options = columnOptions(table, groupBy.column);
  const known = new Set(options.map((option) => option.id));
  const byKey = new Map<string, number[]>();
  for (const row of shown) {
    const id = cellOptionId(cellContent(table, row, groupBy.column));
    const key = id && known.has(id) ? id : emptyGroupKey;
    const rows = byKey.get(key);
    if (rows) rows.push(row);
    else byKey.set(key, [row]);
  }
  const groups: RowGroup[] = options.map((option) => ({
    key: option.id,
    option,
    shown: byKey.get(option.id) ?? [],
    collapsed: collapsed.includes(option.id),
  }));
  const loose = byKey.get(emptyGroupKey);
  if (loose)
    groups.push({ key: emptyGroupKey, option: null, shown: loose, collapsed: collapsed.includes(emptyGroupKey) });
  return groups;
}

export function toggledGroup(view: TableView, key: string): TableView {
  const collapsed = view.collapsed.includes(key)
    ? view.collapsed.filter((known) => known !== key)
    : [...view.collapsed, key].slice(-60);
  return { ...view, collapsed };
}
