import type { BoardElement } from "./scene.ts";

export type Point = { x: number; y: number };
export type Box = { x: number; y: number; width: number; height: number };
export type BoxShape = Box & { type: BoardElement["type"] };

export const boundTextPadding = 5;
export const arrowGap = 6;

export function centerOf(box: Box): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export function elementBounds(element: BoardElement): Box {
  if ((element.type === "arrow" || element.type === "line" || element.type === "freedraw") && element.points.length) {
    const xs = element.points.map((point) => point[0]);
    const ys = element.points.map((point) => point[1]);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    return {
      x: element.x + minX,
      y: element.y + minY,
      width: Math.max(...xs) - minX,
      height: Math.max(...ys) - minY,
    };
  }
  return { x: element.x, y: element.y, width: Math.abs(element.width), height: Math.abs(element.height) };
}

export function unionBounds(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  const minX = Math.min(...boxes.map((box) => box.x));
  const minY = Math.min(...boxes.map((box) => box.y));
  const maxX = Math.max(...boxes.map((box) => box.x + box.width));
  const maxY = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function boundaryPoint(shape: BoxShape, toward: Point, gap = arrowGap): Point {
  const center = centerOf(shape);
  const dx = toward.x - center.x;
  const dy = toward.y - center.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return center;
  const halfWidth = Math.max(shape.width / 2, 1);
  const halfHeight = Math.max(shape.height / 2, 1);
  let scale: number;
  if (shape.type === "ellipse") {
    scale = 1 / Math.sqrt((dx / halfWidth) ** 2 + (dy / halfHeight) ** 2);
  } else if (shape.type === "diamond") {
    scale = 1 / (Math.abs(dx) / halfWidth + Math.abs(dy) / halfHeight);
  } else {
    scale = Math.min(dx === 0 ? Infinity : halfWidth / Math.abs(dx), dy === 0 ? Infinity : halfHeight / Math.abs(dy));
  }
  const extra = gap / length;
  return { x: center.x + dx * (scale + extra), y: center.y + dy * (scale + extra) };
}

export function routeLinear(options: {
  start: BoxShape | null;
  end: BoxShape | null;
  waypoints: readonly Point[];
  startPoint: Point;
  endPoint: Point;
}): Point[] {
  const { start, end, waypoints } = options;
  const startTarget = waypoints[0] ?? (end ? centerOf(end) : options.endPoint);
  const endTarget = waypoints[waypoints.length - 1] ?? (start ? centerOf(start) : options.startPoint);
  const first = start ? boundaryPoint(start, startTarget) : options.startPoint;
  const last = end ? boundaryPoint(end, endTarget) : options.endPoint;
  return [first, ...waypoints, last];
}

export function toRelativePoints(points: readonly Point[]): { x: number; y: number; points: [number, number][] } {
  const origin = points[0] ?? { x: 0, y: 0 };
  return {
    x: round(origin.x),
    y: round(origin.y),
    points: points.map((point) => [round(point.x - origin.x), round(point.y - origin.y)] as [number, number]),
  };
}

export function toAbsolutePoints(element: { x: number; y: number; points: readonly (readonly [number, number])[] }) {
  return element.points.map(([x, y]) => ({ x: element.x + x, y: element.y + y }));
}

export function labelAnchor(points: readonly Point[]): Point {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length % 2 === 1) return points[Math.floor(points.length / 2)] as Point;
  const before = points[points.length / 2 - 1] as Point;
  const after = points[points.length / 2] as Point;
  return { x: (before.x + after.x) / 2, y: (before.y + after.y) / 2 };
}

export function simplifyPolyline(points: readonly Point[], tolerance = 2): Point[] {
  if (points.length <= 2) return [...points];
  const kept: Point[] = [points[0] as Point];
  for (let index = 1; index < points.length - 1; index += 1) {
    const previous = kept[kept.length - 1] as Point;
    const current = points[index] as Point;
    const next = points[index + 1] as Point;
    const area = Math.abs(
      (current.x - previous.x) * (next.y - previous.y) - (current.y - previous.y) * (next.x - previous.x),
    );
    const base = Math.hypot(next.x - previous.x, next.y - previous.y) || 1;
    if (area / base > tolerance) kept.push(current);
  }
  kept.push(points[points.length - 1] as Point);
  return kept;
}

export function boundTextMaxWidth(container: { type: BoardElement["type"]; width: number }, fontSize: number): number {
  if (container.type === "arrow") return Math.max(0.7 * container.width, fontSize * 11);
  if (container.type === "ellipse") return Math.round((container.width / 2) * Math.SQRT2) - boundTextPadding * 2;
  if (container.type === "diamond") return Math.round(container.width / 2) - boundTextPadding * 2;
  return container.width - boundTextPadding * 2;
}

export function round(value: number): number {
  return Math.round(value * 100) / 100;
}
