import { generateNKeysBetween } from "fractional-indexing";
import type { BoardElement } from "./scene.ts";

export const boardLayerMoves = ["front", "back", "forward", "backward"] as const;
export type BoardLayerMove = (typeof boardLayerMoves)[number];

function scopeOf(element: BoardElement, moving: ReadonlySet<string>): string | null {
  return element.frameId && !moving.has(element.frameId) ? element.frameId : null;
}

function inFrameRange(element: BoardElement, frameId: string): boolean {
  return element.frameId === frameId || element.id === frameId;
}

function firstIndex(elements: readonly BoardElement[], test: (element: BoardElement) => boolean): number {
  return elements.findIndex(test);
}

function lastIndex(elements: readonly BoardElement[], test: (element: BoardElement) => boolean): number {
  for (let index = elements.length - 1; index >= 0; index -= 1) {
    if (test(elements[index] as BoardElement)) return index;
  }
  return -1;
}

function shiftToEnd(
  elements: readonly BoardElement[],
  ids: ReadonlySet<string>,
  toFront: boolean,
  frameId: string | null,
): BoardElement[] {
  const indices = elements.flatMap((element, index) => (ids.has(element.id) ? [index] : []));
  const first = indices[0];
  const last = indices.at(-1);
  if (first === undefined || last === undefined) return [...elements];
  const lead = toFront
    ? first
    : frameId
      ? Math.max(
          0,
          firstIndex(elements, (item) => inFrameRange(item, frameId)),
        )
      : 0;
  const trail = toFront
    ? frameId
      ? lastIndex(elements, (item) => inFrameRange(item, frameId))
      : elements.length - 1
    : last;
  const span = elements.slice(lead, trail + 1);
  const moved = span.filter((element) => ids.has(element.id));
  const displaced = span.filter((element) => !ids.has(element.id));
  return [
    ...elements.slice(0, lead),
    ...(toFront ? [...displaced, ...moved] : [...moved, ...displaced]),
    ...elements.slice(trail + 1),
  ];
}

function moveToEnd(elements: readonly BoardElement[], moving: ReadonlySet<string>, toFront: boolean): BoardElement[] {
  const scopes = new Map<string | null, Set<string>>();
  for (const element of elements) {
    if (!moving.has(element.id)) continue;
    const scope = scopeOf(element, moving);
    const ids = scopes.get(scope) ?? new Set<string>();
    ids.add(element.id);
    scopes.set(scope, ids);
  }
  let next = [...elements];
  for (const [scope, ids] of scopes) next = shiftToEnd(next, ids, toFront, scope);
  return next;
}

function runsOf(indices: readonly number[]): number[][] {
  const runs: number[][] = [];
  for (const index of indices) {
    const run = runs.at(-1);
    if (run && run.at(-1) === index - 1) run.push(index);
    else runs.push([index]);
  }
  return runs;
}

function stepTarget(
  elements: readonly BoardElement[],
  boundary: number,
  forward: boolean,
  scope: string | null,
): number {
  const eligible = (element: BoardElement) => !element.isDeleted && (scope === null || element.frameId === scope);
  let candidate = -1;
  if (forward) {
    for (let index = boundary + 1; index < elements.length; index += 1) {
      if (eligible(elements[index] as BoardElement)) {
        candidate = index;
        break;
      }
    }
  } else {
    for (let index = boundary - 1; index >= 0; index -= 1) {
      if (eligible(elements[index] as BoardElement)) {
        candidate = index;
        break;
      }
    }
  }
  const next = elements[candidate];
  if (!next) return -1;
  const pick = (indices: number[]) => (forward ? Math.max(...indices) : Math.min(...indices));
  if (scope === null && (next.frameId || next.type === "frame")) {
    const frameId = next.frameId ?? next.id;
    return forward
      ? lastIndex(elements, (item) => inFrameRange(item, frameId))
      : firstIndex(elements, (item) => inFrameRange(item, frameId));
  }
  const outerGroup = next.groupIds.at(-1);
  if (outerGroup) {
    const members = elements.flatMap((element, index) => (element.groupIds.includes(outerGroup) ? [index] : []));
    return pick(members);
  }
  if (next.type === "text" && next.containerId) {
    const container = elements.findIndex((element) => element.id === next.containerId);
    return container === -1 ? candidate : pick([candidate, container]);
  }
  const label = elements.findIndex((element) => element.type === "text" && element.containerId === next.id);
  return label === -1 ? candidate : pick([candidate, label]);
}

function moveOneStep(elements: readonly BoardElement[], moving: ReadonlySet<string>, forward: boolean): BoardElement[] {
  let next = [...elements];
  const indices = next.flatMap((element, index) => (moving.has(element.id) ? [index] : []));
  const runs = runsOf(indices);
  if (forward) runs.reverse();
  for (const run of runs) {
    const lead = run[0] as number;
    const trail = run.at(-1) as number;
    const boundary = forward ? trail : lead;
    const boundaryElement = next[boundary] as BoardElement;
    const scope = run.some((index) => {
      const frameId = next[index]?.frameId;
      return frameId ? moving.has(frameId) : false;
    })
      ? null
      : scopeOf(boundaryElement, moving);
    const target = stepTarget(next, boundary, forward, scope);
    if (target === -1 || target === boundary) continue;
    const block = next.slice(lead, trail + 1);
    next = forward
      ? [...next.slice(0, lead), ...next.slice(trail + 1, target + 1), ...block, ...next.slice(target + 1)]
      : [...next.slice(0, target), ...block, ...next.slice(target, lead), ...next.slice(trail + 1)];
  }
  return next;
}

export function reorderLayers(
  elements: readonly BoardElement[],
  moving: ReadonlySet<string>,
  move: BoardLayerMove,
): BoardElement[] {
  switch (move) {
    case "front":
      return moveToEnd(elements, moving, true);
    case "back":
      return moveToEnd(elements, moving, false);
    case "forward":
      return moveOneStep(elements, moving, true);
    case "backward":
      return moveOneStep(elements, moving, false);
  }
}

export type LayerIndexChange = { id: string; index: string };

function regenerateAll(elements: readonly BoardElement[]): LayerIndexChange[] {
  const keys = generateNKeysBetween(null, null, elements.length);
  return elements.flatMap((element, position) => {
    const index = keys[position] as string;
    return element.index === index ? [] : [{ id: element.id, index }];
  });
}

export function layerIndexChanges(elements: readonly BoardElement[], moved: ReadonlySet<string>): LayerIndexChange[] {
  if (moved.size === 0) return [];
  const kept = new Array<boolean>(elements.length).fill(false);
  let lower: string | null = null;
  elements.forEach((element, position) => {
    const index = element.index;
    if (moved.has(element.id) || !index || (lower !== null && index <= lower)) return;
    kept[position] = true;
    lower = index;
  });
  const changes: LayerIndexChange[] = [];
  try {
    let position = 0;
    while (position < elements.length) {
      if (kept[position]) {
        position += 1;
        continue;
      }
      const start = position;
      while (position < elements.length && !kept[position]) position += 1;
      const run = elements.slice(start, position);
      if (!run.some((element) => moved.has(element.id))) continue;
      const before = start > 0 ? (elements[start - 1]?.index ?? null) : null;
      const after = position < elements.length ? (elements[position]?.index ?? null) : null;
      const keys = generateNKeysBetween(before, after, run.length);
      run.forEach((element, offset) => {
        const index = keys[offset] as string;
        if (element.index !== index) changes.push({ id: element.id, index });
      });
    }
  } catch {
    return regenerateAll(elements);
  }
  return changes;
}
