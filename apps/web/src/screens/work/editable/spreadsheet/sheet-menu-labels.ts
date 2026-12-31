export type MenuCounts = { rows: number; columns: number };

type GridRange = { startRow: number; endRow: number; startColumn: number; endColumn: number };

export function menuCounts(range: GridRange | undefined): MenuCounts {
  if (!range) return { rows: 1, columns: 1 };
  return {
    rows: Math.max(1, range.endRow - range.startRow + 1),
    columns: Math.max(1, range.endColumn - range.startColumn + 1),
  };
}
