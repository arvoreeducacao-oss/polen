import { pinchedOn, settledOn, type Pinch, type Point, type Seen, type Size, type ZoomView } from "../zoom-view.ts";

const closest = 5;
const closer = 2.5;
const farEnough = 0.28;
const fastEnough = 0.5;
const pulledEnough = 110;

export type PictureStep = "before" | "after";
export type PictureEnd = PictureStep | "close" | "stay";

export function fitted(natural: Size, area: Size): Size {
  const scale = Math.min(1, area.width / natural.width, area.height / natural.height);
  return { width: Math.round(natural.width * scale), height: Math.round(natural.height * scale) };
}

function pictureOn(size: Size): Seen {
  return { size, widest: 1, closest };
}

export function wholePicture(size: Size, area: Size): ZoomView {
  return settledOn({ scale: 1, x: 0, y: 0 }, pictureOn(size), area);
}

export function keptPicture(view: ZoomView, size: Size, area: Size): ZoomView {
  return settledOn(view, pictureOn(size), area);
}

export function pinchedPicture(view: ZoomView, pinch: Pinch, size: Size, area: Size): ZoomView {
  return pinchedOn(view, pinch, pictureOn(size), area);
}

export function tappedTwice(view: ZoomView, at: Point, size: Size, area: Size): ZoomView {
  if (view.scale > 1) return wholePicture(size, area);
  return pinchedPicture(view, { factor: closer / view.scale, from: at, to: at }, size, area);
}

export function slideAxis(moved: Point, slack: number): "side" | "down" | null {
  if (Math.hypot(moved.x, moved.y) < slack) return null;
  if (Math.abs(moved.x) > Math.abs(moved.y)) return "side";
  return moved.y > 0 ? "down" : null;
}

export function slideEnd(input: {
  axis: "side" | "down";
  moved: number;
  ms: number;
  width: number;
  steps: Readonly<Record<PictureStep, boolean>>;
}): PictureEnd {
  const { axis, moved, ms, width, steps } = input;
  const speed = moved / Math.max(ms, 1);
  if (axis === "down") return moved > pulledEnough || (moved > 24 && speed > fastEnough) ? "close" : "stay";
  if (Math.abs(moved) <= width * farEnough && !(Math.abs(moved) > 24 && Math.abs(speed) > fastEnough)) return "stay";
  const step = moved > 0 ? "before" : "after";
  return steps[step] ? step : "stay";
}

export function besideOf<Item extends { id: string }>(
  items: readonly Item[],
  id: string,
): Record<PictureStep, Item | null> {
  const at = items.findIndex((item) => item.id === id);
  if (at < 0) return { before: null, after: null };
  return { before: items[at - 1] ?? null, after: items[at + 1] ?? null };
}
