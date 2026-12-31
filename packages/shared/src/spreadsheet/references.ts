import { columnIndex, columnLetters, maxSheetColumns, maxSheetRows, type CellRange } from "./address.ts";
import { sheetReference } from "./formulas.ts";

export type LineAxis = "rows" | "columns";

export type ReferenceCorner = {
  row: number | null;
  column: number | null;
  rowFixed: boolean;
  columnFixed: boolean;
};

export type FormulaReference = { sheet: string | null; start: ReferenceCorner; end: ReferenceCorner | null };

export type ReferenceRewrite = (reference: FormulaReference) => FormulaReference | null;

export type LineChange =
  | { type: "insert"; axis: LineAxis; at: number; count: number }
  | { type: "delete"; axis: LineAxis; first: number; last: number };

export type Span = { first: number; last: number };

const isWordCharacter = (character: string | undefined) => character !== undefined && /[A-Za-z0-9_.$]/.test(character);

const quotedPrefixPattern = /'(?:[^']|'')+'!/y;
const barePrefixPattern = /[A-Za-z_][A-Za-z0-9_.]*!/y;
const areaPattern = /(\$?)([A-Za-z]{1,3})(\$?)([0-9]{1,7})(?::(\$?)([A-Za-z]{1,3})(\$?)([0-9]{1,7}))?/y;
const columnsPattern = /(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})/y;
const rowsPattern = /(\$?)([0-9]{1,7}):(\$?)([0-9]{1,7})/y;

function rowOf(text: string | undefined): number | null {
  const row = Number(text);
  return Number.isInteger(row) && row >= 1 && row <= maxSheetRows ? row - 1 : null;
}

function corner(
  column: string | undefined,
  columnSign: string | undefined,
  row: string | undefined,
  rowSign: string | undefined,
): ReferenceCorner | null {
  const columnAt = column === undefined ? null : columnIndex(column.toUpperCase());
  const rowAt = row === undefined ? null : rowOf(row);
  if ((column !== undefined && columnAt === null) || (row !== undefined && rowAt === null)) return null;
  return { row: rowAt, column: columnAt, rowFixed: rowSign === "$", columnFixed: columnSign === "$" };
}

function readReference(
  formula: string,
  at: number,
): { start: ReferenceCorner; end: ReferenceCorner | null; stop: number } | null {
  const ends = (end: number) =>
    !isWordCharacter(formula[end]) && formula[end] !== "(" && formula[end] !== "!" && formula[end] !== ":";
  areaPattern.lastIndex = at;
  const area = areaPattern.exec(formula);
  if (area && ends(areaPattern.lastIndex)) {
    const start = corner(area[2], area[1], area[4], area[3]);
    if (!start) return null;
    if (area[6] === undefined) return { start, end: null, stop: areaPattern.lastIndex };
    const end = corner(area[6], area[5], area[8], area[7]);
    return end ? { start, end, stop: areaPattern.lastIndex } : null;
  }
  columnsPattern.lastIndex = at;
  const columns = columnsPattern.exec(formula);
  if (columns && ends(columnsPattern.lastIndex)) {
    const start = corner(columns[2], columns[1], undefined, undefined);
    const end = corner(columns[4], columns[3], undefined, undefined);
    return start && end ? { start, end, stop: columnsPattern.lastIndex } : null;
  }
  rowsPattern.lastIndex = at;
  const rows = rowsPattern.exec(formula);
  if (rows && ends(rowsPattern.lastIndex)) {
    const start = corner(undefined, undefined, rows[2], rows[1]);
    const end = corner(undefined, undefined, rows[4], rows[3]);
    return start && end ? { start, end, stop: rowsPattern.lastIndex } : null;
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

function sheetNameOfPrefix(prefix: string): string {
  const name = prefix.slice(0, -1);
  return name.startsWith("'") ? name.slice(1, -1).replaceAll("''", "'") : name;
}

function cornerText(point: ReferenceCorner): string {
  const column = point.column === null ? "" : `${point.columnFixed ? "$" : ""}${columnLetters(point.column)}`;
  const row = point.row === null ? "" : `${point.rowFixed ? "$" : ""}${point.row + 1}`;
  return `${column}${row}`;
}

function referenceText(reference: Pick<FormulaReference, "start" | "end">): string {
  return reference.end ? `${cornerText(reference.start)}:${cornerText(reference.end)}` : cornerText(reference.start);
}

function sameCorner(left: ReferenceCorner | null, right: ReferenceCorner | null): boolean {
  if (left === null || right === null) return left === right;
  return (
    left.row === right.row &&
    left.column === right.column &&
    left.rowFixed === right.rowFixed &&
    left.columnFixed === right.columnFixed
  );
}

export type RewriteResult = { formula: string; lost: number };

type FormulaPiece = { at: number; stop: number; prefix: string; reference: FormulaReference };

export type FormulaCache = Map<string, readonly FormulaPiece[]>;

const canStartToken = (character: string) => /[A-Za-z0-9_$']/.test(character);

function formulaPieces(formula: string): FormulaPiece[] {
  const pieces: FormulaPiece[] = [];
  let index = 0;
  while (index < formula.length) {
    const character = formula[index] ?? "";
    if (character === '"') {
      index = stringEnd(formula, index, '"');
      continue;
    }
    const previous = formula[index - 1];
    if (!canStartToken(character) || isWordCharacter(previous) || previous === "'") {
      index += 1;
      continue;
    }
    let prefix = "";
    const prefixPattern = character === "'" ? quotedPrefixPattern : barePrefixPattern;
    prefixPattern.lastIndex = index;
    const prefixMatch = prefixPattern.exec(formula);
    if (prefixMatch) prefix = prefixMatch[0];
    else if (character === "'") {
      index = stringEnd(formula, index, "'");
      continue;
    }
    const read = readReference(formula, index + prefix.length);
    if (!read) {
      index += prefix.length || 1;
      continue;
    }
    pieces.push({
      at: index,
      stop: read.stop,
      prefix,
      reference: { sheet: prefix ? sheetNameOfPrefix(prefix) : null, start: read.start, end: read.end },
    });
    index = read.stop;
  }
  return pieces;
}

export function rewriteFormulaReferences(
  formula: string,
  rewrite: ReferenceRewrite,
  cache?: FormulaCache,
): RewriteResult {
  const known = cache?.get(formula);
  const pieces = known ?? formulaPieces(formula);
  if (cache && !known) cache.set(formula, pieces);
  const parts: string[] = [];
  const nextPieces: FormulaPiece[] = [];
  let copied = 0;
  let shift = 0;
  let lost = 0;
  for (const piece of pieces) {
    const { reference, prefix } = piece;
    const next = rewrite(reference);
    const unchanged =
      next !== null &&
      next.sheet === reference.sheet &&
      sameCorner(next.start, reference.start) &&
      sameCorner(next.end, reference.end);
    if (unchanged) {
      nextPieces.push(shift === 0 ? piece : { ...piece, at: piece.at + shift, stop: piece.stop + shift });
      continue;
    }
    parts.push(formula.slice(copied, piece.at));
    let text: string;
    if (next === null) {
      text = `${prefix}#REF!`;
      lost += 1;
    } else {
      const nextPrefix =
        next.sheet === reference.sheet ? prefix : next.sheet === null ? "" : sheetReference(next.sheet);
      text = `${nextPrefix}${referenceText(next)}`;
      nextPieces.push({
        at: piece.at + shift,
        stop: piece.at + shift + text.length,
        prefix: nextPrefix,
        reference: next,
      });
    }
    parts.push(text);
    shift += text.length - (piece.stop - piece.at);
    copied = piece.stop;
  }
  if (parts.length === 0) return { formula, lost };
  parts.push(formula.slice(copied));
  const rewritten = parts.join("");
  cache?.set(rewritten, nextPieces);
  return { formula: rewritten, lost };
}

function lineOf(point: ReferenceCorner, axis: LineAxis): number | null {
  return axis === "rows" ? point.row : point.column;
}

function withLine(point: ReferenceCorner, axis: LineAxis, line: number): ReferenceCorner {
  return axis === "rows" ? { ...point, row: line } : { ...point, column: line };
}

export function lineLimit(axis: LineAxis): number {
  return axis === "rows" ? maxSheetRows : maxSheetColumns;
}

export function shiftSpan(span: Span, change: LineChange): Span | null {
  if (change.type === "insert") {
    if (span.first >= change.at) return { first: span.first + change.count, last: span.last + change.count };
    if (span.last >= change.at) return { first: span.first, last: span.last + change.count };
    return span;
  }
  const removed = change.last - change.first + 1;
  if (span.last < change.first) return span;
  if (span.first > change.last) return { first: span.first - removed, last: span.last - removed };
  if (span.first >= change.first && span.last <= change.last) return null;
  const first = span.first < change.first ? span.first : change.first;
  const last = span.last > change.last ? span.last - removed : change.first - 1;
  return { first, last };
}

export function shiftReference(reference: FormulaReference, change: LineChange): FormulaReference | null {
  const { axis } = change;
  const startLine = lineOf(reference.start, axis);
  const endLine = reference.end ? lineOf(reference.end, axis) : startLine;
  if (startLine === null || endLine === null) return reference;
  const ascending = startLine <= endLine;
  const shifted = shiftSpan({ first: Math.min(startLine, endLine), last: Math.max(startLine, endLine) }, change);
  if (!shifted) return null;
  const limit = lineLimit(axis);
  if (shifted.first >= limit) return null;
  const last = Math.min(shifted.last, limit - 1);
  if (!reference.end)
    return last === shifted.last ? { ...reference, start: withLine(reference.start, axis, last) } : null;
  return {
    ...reference,
    start: withLine(reference.start, axis, ascending ? shifted.first : last),
    end: withLine(reference.end, axis, ascending ? last : shifted.first),
  };
}

function offsetCorner(point: ReferenceCorner, rows: number, columns: number): ReferenceCorner | null {
  const row = point.row === null || point.rowFixed ? point.row : point.row + rows;
  const column = point.column === null || point.columnFixed ? point.column : point.column + columns;
  if (row !== null && (row < 0 || row >= maxSheetRows)) return null;
  if (column !== null && (column < 0 || column >= maxSheetColumns)) return null;
  return { ...point, row, column };
}

export function offsetRelativeReferences(formula: string, rows: number, columns: number): RewriteResult {
  return rewriteFormulaReferences(formula, (reference) => {
    const start = offsetCorner(reference.start, rows, columns);
    const end = reference.end ? offsetCorner(reference.end, rows, columns) : null;
    if (!start || (reference.end && !end)) return null;
    return { ...reference, start, end };
  });
}

export function referenceInside(reference: FormulaReference, range: CellRange): boolean {
  const corners = reference.end ? [reference.start, reference.end] : [reference.start];
  return corners.every(
    (point) =>
      point.row !== null &&
      point.column !== null &&
      point.row >= range.start.row &&
      point.row <= range.end.row &&
      point.column >= range.start.column &&
      point.column <= range.end.column,
  );
}

export function offsetReference(reference: FormulaReference, rows: number, columns: number): FormulaReference {
  const move = (point: ReferenceCorner): ReferenceCorner => ({
    ...point,
    row: point.row === null ? null : point.row + rows,
    column: point.column === null ? null : point.column + columns,
  });
  return { ...reference, start: move(reference.start), end: reference.end ? move(reference.end) : null };
}
