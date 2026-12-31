export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type ZoomView = Point & { scale: number };
export type Seen = { size: Size; widest: number; closest: number };
export type Pinch = { factor: number; from: Point; to: Point };

export function between(value: number, least: number, most: number): number {
  return Math.min(most, Math.max(least, value));
}

export function middle(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function apart(a: Point, b: Point): number {
  return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
}

function edge(place: number, shown: number, room: number): number {
  return shown <= room ? (room - shown) / 2 : between(place, room - shown, 0);
}

export function settledOn(view: ZoomView, { size, widest, closest }: Seen, area: Size): ZoomView {
  const scale = between(view.scale, widest, closest);
  return {
    scale,
    x: edge(view.x, size.width * scale, area.width),
    y: edge(view.y, size.height * scale, area.height),
  };
}

export function pinchedOn(view: ZoomView, pinch: Pinch, seen: Seen, area: Size): ZoomView {
  const scale = between(view.scale * pinch.factor, seen.widest, seen.closest);
  const grown = scale / view.scale;
  return settledOn(
    {
      scale,
      x: pinch.to.x - (pinch.from.x - view.x) * grown,
      y: pinch.to.y - (pinch.from.y - view.y) * grown,
    },
    seen,
    area,
  );
}
