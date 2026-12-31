export type ColumnLayout = {
  headerWidth: number;
  frozenColumns: number;
  scrollX: number;
  columnCount: number;
  widthOf: (column: number) => number;
};

export const edgeTolerance = 4;

export function columnEdgeAt(x: number, layout: ColumnLayout): number | null {
  const { headerWidth, frozenColumns, scrollX, columnCount, widthOf } = layout;
  let right = headerWidth;
  let frozenRight = headerWidth;
  for (let column = 0; column < columnCount; column += 1) {
    right += widthOf(column);
    const frozen = column < frozenColumns;
    const edge = frozen ? right : right - scrollX;
    if (frozen) frozenRight = right;
    if (!frozen && edge <= frozenRight) continue;
    if (Math.abs(x - edge) <= edgeTolerance) return column;
    if (edge > x + edgeTolerance) return null;
  }
  return null;
}

export function sheetScrollX(widthOf: (column: number) => number, startColumn: number, offsetX: number): number {
  let total = offsetX;
  for (let column = 0; column < startColumn; column += 1) total += widthOf(column);
  return total;
}
