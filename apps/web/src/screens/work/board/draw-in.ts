import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";

type Point = readonly [number, number];

export type DrawStep = { start: number; duration: number };

export type DrawFrame = { elements: ExcalidrawElement[]; done: boolean };

export const drawDurationMs = 520;
const staggerMs = 110;
const longestRunMs = 2600;
const outlineShare = 0.78;
const ellipseSegments = 48;
const cornerSegments = 6;
const adaptiveRadius = 32;

const outlined = new Set(["rectangle", "diamond", "ellipse"]);
const linear = new Set(["arrow", "line"]);

function isLinear(element: ExcalidrawElement): boolean {
  return linear.has(element.type);
}

function containerOf(element: ExcalidrawElement): string | null {
  return "containerId" in element && typeof element.containerId === "string" ? element.containerId : null;
}

function pointsOf(element: ExcalidrawElement): Point[] {
  return "points" in element && Array.isArray(element.points) ? (element.points as Point[]) : [];
}

export function newElementIds(before: readonly ExcalidrawElement[], after: readonly ExcalidrawElement[]): Set<string> {
  const known = new Set(before.filter((element) => !element.isDeleted).map((element) => element.id));
  return new Set(after.filter((element) => !element.isDeleted && !known.has(element.id)).map((element) => element.id));
}

export type Viewport = { scrollX: number; scrollY: number; zoom: number; width: number; height: number };

export function outOfView(viewport: Viewport, elements: readonly ExcalidrawElement[]): boolean {
  const left = -viewport.scrollX;
  const top = -viewport.scrollY;
  const right = left + viewport.width / viewport.zoom;
  const bottom = top + viewport.height / viewport.zoom;
  return elements.some((element) => {
    const points = pointsOf(element);
    const xs = points.length ? points.map((point) => element.x + point[0]) : [element.x, element.x + element.width];
    const ys = points.length ? points.map((point) => element.y + point[1]) : [element.y, element.y + element.height];
    return Math.min(...xs) < left || Math.max(...xs) > right || Math.min(...ys) < top || Math.max(...ys) > bottom;
  });
}

export function drawPlan(elements: readonly ExcalidrawElement[], ids: ReadonlySet<string>): Map<string, DrawStep> {
  const drawn = elements.filter((element) => ids.has(element.id) && !element.isDeleted && !containerOf(element));
  const ordered = [...drawn.filter((element) => !isLinear(element)), ...drawn.filter(isLinear)];
  const stagger = ordered.length > 1 ? Math.min(staggerMs, (longestRunMs - drawDurationMs) / (ordered.length - 1)) : 0;
  const plan = new Map<string, DrawStep>();
  ordered.forEach((element, index) => plan.set(element.id, { start: index * stagger, duration: drawDurationMs }));
  for (const element of elements) {
    const container = containerOf(element);
    if (!container || !ids.has(element.id)) continue;
    const owner = plan.get(container);
    plan.set(element.id, {
      start: owner ? owner.start + owner.duration * outlineShare : 0,
      duration: owner ? owner.duration * (1 - outlineShare) + 120 : drawDurationMs,
    });
  }
  return plan;
}

function outlinePoints(element: ExcalidrawElement): Point[] {
  const { width, height } = element;
  if (element.type === "ellipse") {
    return Array.from({ length: ellipseSegments + 1 }, (_, index) => {
      const angle = -Math.PI / 2 + (index / ellipseSegments) * Math.PI * 2;
      return [width / 2 + (width / 2) * Math.cos(angle), height / 2 + (height / 2) * Math.sin(angle)] as const;
    });
  }
  if (element.type === "diamond") {
    return [
      [width / 2, 0],
      [width, height / 2],
      [width / 2, height],
      [0, height / 2],
      [width / 2, 0],
    ];
  }
  const radius = cornerRadius(element);
  if (radius <= 0) {
    return [
      [0, 0],
      [width, 0],
      [width, height],
      [0, height],
      [0, 0],
    ];
  }
  const corners: [number, number, number][] = [
    [width - radius, radius, -Math.PI / 2],
    [width - radius, height - radius, 0],
    [radius, height - radius, Math.PI / 2],
    [radius, radius, Math.PI],
  ];
  const path: Point[] = [[radius, 0]];
  for (const [centerX, centerY, startAngle] of corners) {
    for (let step = 0; step <= cornerSegments; step += 1) {
      const angle = startAngle + (step / cornerSegments) * (Math.PI / 2);
      path.push([centerX + radius * Math.cos(angle), centerY + radius * Math.sin(angle)]);
    }
  }
  path.push([radius, 0]);
  return path;
}

export function cornerRadius(element: ExcalidrawElement): number {
  const roundness = "roundness" in element ? (element.roundness as { type?: number; value?: number } | null) : null;
  if (!roundness) return 0;
  const shortest = Math.min(element.width, element.height);
  if (roundness.type === 3) {
    const fixed = roundness.value ?? adaptiveRadius;
    return shortest <= fixed / 0.25 ? shortest * 0.25 : fixed;
  }
  return shortest * 0.25;
}

export function partialPath(points: readonly Point[], progress: number): Point[] {
  if (points.length < 2) return [...points];
  const lengths = points.slice(1).map((point, index) => {
    const previous = points[index] as Point;
    return Math.hypot(point[0] - previous[0], point[1] - previous[1]);
  });
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let left = Math.max(0, Math.min(1, progress)) * total;
  const path: Point[] = [points[0] as Point];
  for (const [index, length] of lengths.entries()) {
    const from = points[index] as Point;
    const to = points[index + 1] as Point;
    if (left >= length) {
      path.push(to);
      left -= length;
      continue;
    }
    const share = length === 0 ? 0 : left / length;
    path.push([from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share]);
    break;
  }
  return path;
}

function easeOut(value: number): number {
  return 1 - (1 - value) ** 3;
}

function strokeOnly(element: ExcalidrawElement, points: Point[]): ExcalidrawElement {
  return {
    ...element,
    id: `${element.id}:trace`,
    type: "line",
    points,
    backgroundColor: "transparent",
    roundness: element.type === "ellipse" ? { type: 2 } : null,
    boundElements: null,
    startBinding: null,
    endBinding: null,
    startArrowhead: null,
    endArrowhead: null,
    lastCommittedPoint: null,
    polygon: false,
  } as unknown as ExcalidrawElement;
}

function faded(element: ExcalidrawElement, progress: number): ExcalidrawElement {
  return { ...element, opacity: Math.round(element.opacity * progress) } as ExcalidrawElement;
}

export function drawnElement(element: ExcalidrawElement, progress: number): ExcalidrawElement[] {
  if (progress >= 1) return [element];
  if (progress <= 0) return [];
  const eased = easeOut(progress);
  if (outlined.has(element.type)) {
    const traced = strokeOnly(element, partialPath(outlinePoints(element), Math.min(1, eased / outlineShare)));
    if (eased < outlineShare) return [traced];
    return [traced, faded(element, (eased - outlineShare) / (1 - outlineShare))];
  }
  if (isLinear(element)) {
    return [
      {
        ...element,
        points: partialPath(pointsOf(element), eased),
        startBinding: null,
        endBinding: null,
        endArrowhead: null,
        startArrowhead: null,
      } as unknown as ExcalidrawElement,
    ];
  }
  if (element.type === "freedraw") {
    const points = pointsOf(element);
    return [
      { ...element, points: points.slice(0, Math.max(1, Math.ceil(points.length * eased))) } as ExcalidrawElement,
    ];
  }
  return [faded(element, eased)];
}

export function drawFrame(
  elements: readonly ExcalidrawElement[],
  plan: ReadonlyMap<string, DrawStep>,
  elapsed: number,
): DrawFrame {
  let done = true;
  const frame = elements.flatMap((element) => {
    const step = plan.get(element.id);
    if (!step) return [element];
    const progress = (elapsed - step.start) / step.duration;
    if (progress < 1) done = false;
    return drawnElement(element, progress);
  });
  return { elements: frame, done };
}
