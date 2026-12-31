export const maxSheetRows = 1_048_576;
export const maxSheetColumns = 16_384;

export type CellPosition = { row: number; column: number };
export type CellRange = { start: CellPosition; end: CellPosition };

const cellPattern = /^\$?([A-Za-z]{1,3})\$?([1-9][0-9]{0,6})$/;
const columnPattern = /^\$?([A-Za-z]{1,3})$/;

export function columnIndex(letters: string): number | null {
  if (!/^[A-Za-z]{1,3}$/.test(letters)) return null;
  let index = 0;
  for (const letter of letters.toUpperCase()) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1 < maxSheetColumns ? index - 1 : null;
}

export function columnLetters(index: number): string {
  let rest = index + 1;
  let letters = "";
  while (rest > 0) {
    const remainder = (rest - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    rest = Math.floor((rest - 1) / 26);
  }
  return letters;
}

export function parseCell(address: string): CellPosition | null {
  const match = cellPattern.exec(address.trim());
  if (!match) return null;
  const column = columnIndex(match[1]!);
  const row = Number(match[2]) - 1;
  if (column === null || row >= maxSheetRows) return null;
  return { row, column };
}

export function cellAddress(position: CellPosition): string {
  return `${columnLetters(position.column)}${position.row + 1}`;
}

export function parseRange(text: string): CellRange | null {
  const parts = text.trim().split(":");
  if (parts.length > 2) return null;
  const first = parseCell(parts[0]!);
  const second = parts.length === 2 ? parseCell(parts[1]!) : first;
  if (!first || !second) return null;
  return {
    start: { row: Math.min(first.row, second.row), column: Math.min(first.column, second.column) },
    end: { row: Math.max(first.row, second.row), column: Math.max(first.column, second.column) },
  };
}

export function parseColumnSpan(text: string): { first: number; last: number } | null {
  const parts = text.trim().split(":");
  if (parts.length > 2) return null;
  const read = (part: string) => {
    const match = columnPattern.exec(part.trim());
    return match ? columnIndex(match[1]!) : null;
  };
  const first = read(parts[0]!);
  const last = parts.length === 2 ? read(parts[1]!) : first;
  if (first === null || last === null) return null;
  return { first: Math.min(first, last), last: Math.max(first, last) };
}

export function parseRowSpan(text: string): { first: number; last: number } | null {
  const parts = text.trim().split(":");
  if (parts.length > 2) return null;
  const read = (part: string) => {
    const match = /^\$?([1-9][0-9]{0,6})$/.exec(part.trim());
    const row = match ? Number(match[1]) - 1 : null;
    return row !== null && row < maxSheetRows ? row : null;
  };
  const first = read(parts[0]!);
  const last = parts.length === 2 ? read(parts[1]!) : first;
  if (first === null || last === null) return null;
  return { first: Math.min(first, last), last: Math.max(first, last) };
}

export function rangeAddress(range: CellRange): string {
  const start = cellAddress(range.start);
  const end = cellAddress(range.end);
  return start === end ? start : `${start}:${end}`;
}

export function rangeRows(range: CellRange): number {
  return range.end.row - range.start.row + 1;
}

export function rangeColumns(range: CellRange): number {
  return range.end.column - range.start.column + 1;
}

export function rangeArea(range: CellRange): number {
  return rangeRows(range) * rangeColumns(range);
}

export function rangesOverlap(a: CellRange, b: CellRange): boolean {
  return (
    a.start.row <= b.end.row &&
    b.start.row <= a.end.row &&
    a.start.column <= b.end.column &&
    b.start.column <= a.end.column
  );
}

export function rangeContains(range: CellRange, position: CellPosition): boolean {
  return (
    position.row >= range.start.row &&
    position.row <= range.end.row &&
    position.column >= range.start.column &&
    position.column <= range.end.column
  );
}

export function splitSheetQualifiedRange(text: string): { sheet: string | null; range: string } {
  const trimmed = text.trim();
  const bang = trimmed.lastIndexOf("!");
  if (bang < 0) return { sheet: null, range: trimmed };
  const rawSheet = trimmed.slice(0, bang);
  const sheet =
    rawSheet.startsWith("'") && rawSheet.endsWith("'") && rawSheet.length >= 2
      ? rawSheet.slice(1, -1).replaceAll("''", "'")
      : rawSheet;
  return { sheet, range: trimmed.slice(bang + 1) };
}
