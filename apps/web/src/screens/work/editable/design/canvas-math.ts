import type { DesignBounds } from "@polen/shared";

export type CanvasView = { x: number; y: number; zoom: number };
export type CanvasPoint = { x: number; y: number };
export type CanvasSize = { width: number; height: number };

export const minZoom = 0.05;
export const maxZoom = 4;
export const fitPadding = 56;

const zoomSteps = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(maxZoom, Math.max(minZoom, zoom));
}

export function zoomAt(view: CanvasView, zoom: number, point: CanvasPoint): CanvasView {
  const next = clampZoom(zoom);
  const worldX = (point.x - view.x) / view.zoom;
  const worldY = (point.y - view.y) / view.zoom;
  return { x: point.x - worldX * next, y: point.y - worldY * next, zoom: next };
}

const pinchDoubles = 50;
const pinchLargest = 50;
const wheelReach = 0.3725;
const wheelHalf = 64.5;

export function wheelZoomFactor(deltaY: number, pinch = false): number {
  const size = Math.abs(deltaY);
  if (pinch && size < pinchLargest) return 2 ** (-deltaY / pinchDoubles);
  return Math.exp((-Math.sign(deltaY) * wheelReach * size) / (size + wheelHalf));
}

export const gridStep = 20;

export function canvasGrid(view: CanvasView): { step: number; x: number; y: number } {
  const level = Math.log2(view.zoom);
  const step = gridStep * 2 ** (level - Math.round(level));
  const offset = (at: number) => (((at - step / 2) % step) + step) % step;
  return { step, x: offset(view.x), y: offset(view.y) };
}

export function zoomStep(zoom: number, direction: 1 | -1): number {
  if (direction > 0) return zoomSteps.find((step) => step > zoom + 0.001) ?? maxZoom;
  return [...zoomSteps].reverse().find((step) => step < zoom - 0.001) ?? minZoom;
}

export function fitView(bounds: DesignBounds, viewport: CanvasSize, padding = fitPadding, most = 1): CanvasView {
  if (bounds.width <= 0 || bounds.height <= 0 || viewport.width <= 0 || viewport.height <= 0) {
    return { x: padding, y: padding, zoom: 1 };
  }
  const zoom = clampZoom(
    Math.min(most, (viewport.width - padding * 2) / bounds.width, (viewport.height - padding * 2) / bounds.height),
  );
  return {
    x: (viewport.width - bounds.width * zoom) / 2 - bounds.x * zoom,
    y: (viewport.height - bounds.height * zoom) / 2 - bounds.y * zoom,
    zoom,
  };
}

export function toWorld(view: CanvasView, point: CanvasPoint): CanvasPoint {
  return { x: (point.x - view.x) / view.zoom, y: (point.y - view.y) / view.zoom };
}

export function toScreen(view: CanvasView, point: CanvasPoint): CanvasPoint {
  return { x: point.x * view.zoom + view.x, y: point.y * view.zoom + view.y };
}

export function visibleWorld(view: CanvasView, viewport: CanvasSize): DesignBounds {
  const origin = toWorld(view, { x: 0, y: 0 });
  return { x: origin.x, y: origin.y, width: viewport.width / view.zoom, height: viewport.height / view.zoom };
}

export function centerOn(view: CanvasView, viewport: CanvasSize, point: CanvasPoint): CanvasView {
  return { ...view, x: viewport.width / 2 - point.x * view.zoom, y: viewport.height / 2 - point.y * view.zoom };
}

export type MinimapMap = { scale: number; x: number; y: number };

export function unionBounds(a: DesignBounds, b: DesignBounds): DesignBounds {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

export function minimapMap(world: DesignBounds, box: CanvasSize, padding = 8): MinimapMap {
  const scale = Math.min(
    (box.width - padding * 2) / Math.max(1, world.width),
    (box.height - padding * 2) / Math.max(1, world.height),
  );
  return {
    scale,
    x: (box.width - world.width * scale) / 2 - world.x * scale,
    y: (box.height - world.height * scale) / 2 - world.y * scale,
  };
}

export function minimapRect(map: MinimapMap, rect: DesignBounds): DesignBounds {
  return {
    x: rect.x * map.scale + map.x,
    y: rect.y * map.scale + map.y,
    width: rect.width * map.scale,
    height: rect.height * map.scale,
  };
}

export function minimapToWorld(map: MinimapMap, point: CanvasPoint): CanvasPoint {
  return { x: (point.x - map.x) / map.scale, y: (point.y - map.y) / map.scale };
}

export function pinchView(
  start: CanvasView,
  from: [CanvasPoint, CanvasPoint],
  to: [CanvasPoint, CanvasPoint],
): CanvasView {
  const before = Math.max(1, Math.hypot(from[1].x - from[0].x, from[1].y - from[0].y));
  const after = Math.hypot(to[1].x - to[0].x, to[1].y - to[0].y);
  const zoom = clampZoom(start.zoom * (after / before));
  const startMiddle = { x: (from[0].x + from[1].x) / 2, y: (from[0].y + from[1].y) / 2 };
  const middle = { x: (to[0].x + to[1].x) / 2, y: (to[0].y + to[1].y) / 2 };
  const world = toWorld(start, startMiddle);
  return { x: middle.x - world.x * zoom, y: middle.y - world.y * zoom, zoom };
}
