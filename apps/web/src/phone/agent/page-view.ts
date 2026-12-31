import { agentBrowserViewport } from "@polen/shared";
import {
  between,
  pinchedOn,
  settledOn,
  type Pinch,
  type Point,
  type Seen,
  type Size,
  type ZoomView,
} from "../zoom-view.ts";

export type { Point, Size };
export type PageView = ZoomView;

const page: Size = agentBrowserViewport;
const closest = 2.5;
const lowestShown = 0.7;
const revealedAt = 0.45;

function pageOn(area: Size): Seen {
  return { size: page, widest: Math.min(area.width / page.width, area.height / page.height), closest };
}

export function settled(view: PageView, area: Size): PageView {
  return settledOn(view, pageOn(area), area);
}

export function openingView(area: Size): PageView {
  return settled({ scale: Math.max(area.width / page.width, area.height / page.height), x: 0, y: 0 }, area);
}

export function dragged(view: PageView, by: Point, area: Size): { view: PageView; left: number } {
  const next = settled({ ...view, x: view.x + by.x, y: view.y + by.y }, area);
  return { view: next, left: by.y - (next.y - view.y) };
}

export function pinched(view: PageView, pinch: Pinch, area: Size): PageView {
  return pinchedOn(view, pinch, pageOn(area), area);
}

export function pagePoint(view: PageView, touch: Point): Point {
  return {
    x: Math.round(between((touch.x - view.x) / view.scale, 0, page.width)),
    y: Math.round(between((touch.y - view.y) / view.scale, 0, page.height)),
  };
}

export function revealed(view: PageView, point: Point, area: Size): PageView {
  const kept = settled(view, area);
  const shownAt = point.y * kept.scale + kept.y;
  if (shownAt >= 0 && shownAt <= area.height * lowestShown) return kept;
  return settled({ ...kept, y: area.height * revealedAt - point.y * kept.scale }, area);
}
