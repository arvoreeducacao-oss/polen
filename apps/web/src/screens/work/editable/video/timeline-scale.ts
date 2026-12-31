import { htmlDeckStripLimit } from "@polen/shared";

export const clipHeight = 64;
const shortestClip = 44;
const labelRoom = 58;
const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];

function rulerStep(perSecond: number): number {
  return steps.find((candidate) => candidate * perSecond >= labelRoom) ?? 3600;
}

export type TimelineScale = { perSecond: number; width: number; zoom: number; mostZoom: number };

export function timelineScale(options: {
  room: number;
  lengths: readonly number[];
  ratio: number;
  zoom: number;
}): TimelineScale {
  const { room, lengths, ratio } = options;
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const shortest = Math.min(...lengths);
  const longest = Math.max(...lengths);
  const fitted = Math.max(room / total, shortestClip / shortest);
  const mostZoom = Math.max(1, Math.min(8, (htmlDeckStripLimit * clipHeight * ratio) / (longest * fitted)));
  const zoom = Math.max(1, Math.min(mostZoom, options.zoom));
  const perSecond = fitted * zoom;
  return { perSecond, width: total * perSecond, zoom, mostZoom };
}

export function rulerMarks(total: number, perSecond: number): number[] {
  const step = rulerStep(perSecond);
  const marks: number[] = [];
  for (let at = 0; at < total; at += step) marks.push(at);
  return marks;
}

export function rulerTick(perSecond: number): number {
  const step = rulerStep(perSecond);
  return step <= 2 ? step / 4 : step / 5;
}

export function frameTimes(seconds: number, clipWidth: number, ratio: number): number[] {
  const cell = clipHeight * ratio;
  const count = Math.max(1, Math.min(htmlDeckStripLimit, Math.ceil(clipWidth / cell - 0.05)));
  return Array.from({ length: count }, (_, at) => {
    const middle = Math.min(clipWidth, (at + 0.5) * cell) / clipWidth;
    return Math.round(Math.min(seconds, Math.max(0, middle * seconds)) * 100) / 100;
  });
}

export function apart(places: readonly number[], gap: number, end: number): number[] {
  const order = places.map((_, index) => index).sort((a, b) => (places[a] ?? 0) - (places[b] ?? 0) || a - b);
  const room = Math.min(gap, order.length > 1 ? end / (order.length - 1) : gap);
  const spread = places.map((place) => Math.max(0, Math.min(end, place)));
  let least = 0;
  for (const index of order) {
    spread[index] = Math.max(least, spread[index] ?? 0);
    least = spread[index] + room;
  }
  let most = end;
  for (const index of order.toReversed()) {
    spread[index] = Math.min(most, spread[index] ?? 0);
    most = spread[index] - room;
  }
  return spread;
}
