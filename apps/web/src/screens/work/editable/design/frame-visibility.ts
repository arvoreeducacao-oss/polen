import type { DesignBounds } from "@polen/shared";
import type { CanvasSize, CanvasView } from "./canvas-math.ts";

export const liveFrameZoom = 1;
export const liveFrameKeepRatio = 0.8;
export const liveFrameAreaBudget = 12_000_000;
export const frameLabelNameWidth = 40;
export const frameLabelDeviceWidth = 120;
export const frameLabelHeight = 20;

type PlacedFrame = DesignBounds & { id: string };

function screenRect(frame: DesignBounds, view: CanvasView): DesignBounds {
  return {
    x: frame.x * view.zoom + view.x,
    y: frame.y * view.zoom + view.y,
    width: frame.width * view.zoom,
    height: frame.height * view.zoom,
  };
}

function nearViewport(rect: DesignBounds, viewport: CanvasSize, margin: number): boolean {
  const marginX = viewport.width * margin;
  const marginY = viewport.height * margin;
  return (
    rect.x + rect.width >= -marginX &&
    rect.y + rect.height >= -marginY &&
    rect.x <= viewport.width + marginX &&
    rect.y <= viewport.height + marginY
  );
}

export type LiveFrameOptions = {
  pinned?: ReadonlySet<string>;
  wanted?: ReadonlySet<string>;
  previous?: ReadonlySet<string>;
  pixelRatio?: number;
  pictureWidth?: (frame: DesignBounds) => number;
  areaBudget?: number;
};

function liveNeed(frame: DesignBounds, view: CanvasView, pixelRatio: number, pictureWidth: number): number {
  const sharpness = (frame.width * view.zoom * pixelRatio) / Math.max(1, pictureWidth);
  return Math.max(view.zoom / liveFrameZoom, sharpness);
}

export function mountedFrameIds(
  frames: readonly PlacedFrame[],
  view: CanvasView,
  viewport: CanvasSize,
  options: LiveFrameOptions = {},
): Set<string> {
  const {
    pinned = new Set<string>(),
    wanted = new Set<string>(),
    previous = new Set<string>(),
    pixelRatio = 1,
    pictureWidth = (frame) => frame.width * 2,
    areaBudget = liveFrameAreaBudget,
  } = options;
  const mounted = new Set<string>();
  let used = 0;
  for (const frame of frames) {
    if (!pinned.has(frame.id)) continue;
    mounted.add(frame.id);
    used += frame.width * frame.height;
  }
  if (viewport.width <= 0 || viewport.height <= 0) return mounted;
  const center = { x: viewport.width / 2, y: viewport.height / 2 };
  const candidates: { frame: PlacedFrame; distance: number; isWanted: boolean }[] = [];
  for (const frame of frames) {
    if (pinned.has(frame.id)) continue;
    const rect = screenRect(frame, view);
    const wasMounted = previous.has(frame.id);
    const need = liveNeed(frame, view, pixelRatio, pictureWidth(frame));
    const isWanted = wanted.has(frame.id);
    const sharpEnough = isWanted || need >= (wasMounted ? liveFrameKeepRatio : 1);
    const closeEnough = nearViewport(rect, viewport, wasMounted ? 1 : 0.5);
    if (!sharpEnough || !closeEnough) continue;
    const distance = Math.hypot(rect.x + rect.width / 2 - center.x, rect.y + rect.height / 2 - center.y);
    candidates.push({ frame, distance, isWanted });
  }
  candidates.sort((a, b) => Number(b.isWanted) - Number(a.isWanted) || a.distance - b.distance);
  for (const [position, { frame }] of candidates.entries()) {
    const area = frame.width * frame.height;
    const first = position === 0 && mounted.size === 0;
    if (!first && used + area > areaBudget) continue;
    mounted.add(frame.id);
    used += area;
  }
  return mounted;
}

export function sameFrameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

export type FrameLabelMode = "hidden" | "name" | "full";

export function frameLabelMode(screenWidth: number, isSelected: boolean, covered = false): FrameLabelMode {
  if (isSelected) return "full";
  if (covered || screenWidth < frameLabelNameWidth) return "hidden";
  if (screenWidth < frameLabelDeviceWidth) return "name";
  return "full";
}

export function framesWithCoveredLabels(frames: readonly PlacedFrame[], zoom: number): Set<string> {
  const covered = new Set<string>();
  if (zoom <= 0) return covered;
  const labelHeight = frameLabelHeight / zoom;
  for (const frame of frames) {
    const top = frame.y - labelHeight;
    const right = frame.x + frame.width;
    const blocked = frames.some(
      (other) =>
        other.id !== frame.id &&
        other.x < right &&
        other.x + other.width > frame.x &&
        other.y < frame.y &&
        other.y + other.height > top,
    );
    if (blocked) covered.add(frame.id);
  }
  return covered;
}
