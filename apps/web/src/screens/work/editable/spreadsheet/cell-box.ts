export type CellRect = { x: number; y: number; width: number; height: number };
export type CellBox = { left: number; top: number; width: number; height: number };

export type GridView = {
  headerWidth: number;
  headerHeight: number;
  frozenRight: number;
  frozenBottom: number;
  frozenRows: number;
  frozenColumns: number;
  scrollX: number;
  scrollY: number;
  width: number;
  height: number;
};

function span(
  start: number,
  size: number,
  scroll: number,
  frozen: boolean,
  edge: number,
  header: number,
  limit: number,
) {
  const from = frozen ? start : start - scroll;
  const floor = frozen ? header : edge;
  const low = Math.max(from, floor);
  const high = Math.min(from + size, limit);
  return high > low ? { start: low, size: high - low } : null;
}

export function cellBox(rect: CellRect, cell: { row: number; column: number }, view: GridView): CellBox | null {
  const across = span(
    rect.x,
    rect.width,
    view.scrollX,
    cell.column < view.frozenColumns,
    view.frozenRight,
    view.headerWidth,
    view.width,
  );
  const down = span(
    rect.y,
    rect.height,
    view.scrollY,
    cell.row < view.frozenRows,
    view.frozenBottom,
    view.headerHeight,
    view.height,
  );
  if (!across || !down) return null;
  return { left: across.start, top: down.start, width: across.size, height: down.size };
}

export function scrolledBy(sizeOf: (index: number) => number, start: number, offset: number): number {
  let total = offset;
  for (let index = 0; index < start; index += 1) total += sizeOf(index);
  return total;
}
