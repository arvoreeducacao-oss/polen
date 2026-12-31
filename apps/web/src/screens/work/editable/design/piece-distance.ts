export type PieceRect = { x: number; y: number; w: number; h: number };
export type DistanceLine = { x1: number; y1: number; x2: number; y2: number; value: number };

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function line(x1: number, y1: number, x2: number, y2: number): DistanceLine {
  return { x1, y1, x2, y2, value: round(Math.abs(x2 - x1) + Math.abs(y2 - y1)) };
}

function contains(outer: PieceRect, inner: PieceRect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h
  );
}

function insideLines(outer: PieceRect, inner: PieceRect): DistanceLine[] {
  const middleX = inner.x + inner.w / 2;
  const middleY = inner.y + inner.h / 2;
  return [
    line(middleX, outer.y, middleX, inner.y),
    line(inner.x + inner.w, middleY, outer.x + outer.w, middleY),
    line(middleX, inner.y + inner.h, middleX, outer.y + outer.h),
    line(outer.x, middleY, inner.x, middleY),
  ].filter((item) => item.value > 0);
}

function sharedMiddle(start: number, end: number, otherStart: number, otherEnd: number): number {
  const from = Math.max(start, otherStart);
  const to = Math.min(end, otherEnd);
  return from <= to ? (from + to) / 2 : (start + end) / 2;
}

export function pieceDistances(selected: PieceRect, pointed: PieceRect): DistanceLine[] {
  if (contains(pointed, selected)) return insideLines(pointed, selected);
  if (contains(selected, pointed)) return insideLines(selected, pointed);
  const lines: DistanceLine[] = [];
  const right = selected.x + selected.w;
  const bottom = selected.y + selected.h;
  const middleY = sharedMiddle(selected.y, bottom, pointed.y, pointed.y + pointed.h);
  const middleX = sharedMiddle(selected.x, right, pointed.x, pointed.x + pointed.w);
  if (pointed.x >= right) lines.push(line(right, middleY, pointed.x, middleY));
  else if (pointed.x + pointed.w <= selected.x) lines.push(line(pointed.x + pointed.w, middleY, selected.x, middleY));
  if (pointed.y >= bottom) lines.push(line(middleX, bottom, middleX, pointed.y));
  else if (pointed.y + pointed.h <= selected.y) lines.push(line(middleX, pointed.y + pointed.h, middleX, selected.y));
  return lines.filter((item) => item.value > 0);
}
