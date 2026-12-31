import { z } from "zod";

export const videoMarkLimits = { strokes: 24, points: 160 } as const;

const share = z.number().min(0).max(1);
export const VideoMarkPoint = z.tuple([share, share]);
export type VideoMarkPoint = z.infer<typeof VideoMarkPoint>;
export const VideoMarkStroke = z.array(VideoMarkPoint).min(1).max(videoMarkLimits.points);
export type VideoMarkStroke = z.infer<typeof VideoMarkStroke>;
export const VideoMark = z.array(VideoMarkStroke).max(videoMarkLimits.strokes);
export type VideoMark = z.infer<typeof VideoMark>;

export type VideoMarkBox = { left: number; top: number; right: number; bottom: number };

const clean = (value: number) => Math.round(Math.max(0, Math.min(1, value)) * 1e4) / 1e4;

function awayFrom(point: VideoMarkPoint, start: VideoMarkPoint, end: VideoMarkPoint): number {
  const across = end[0] - start[0];
  const down = end[1] - start[1];
  const length = across * across + down * down;
  const along =
    length === 0
      ? 0
      : Math.max(0, Math.min(1, ((point[0] - start[0]) * across + (point[1] - start[1]) * down) / length));
  return Math.hypot(point[0] - start[0] - along * across, point[1] - start[1] - along * down);
}

function withoutExtra(points: readonly VideoMarkPoint[], slack: number): VideoMarkPoint[] {
  const kept = new Set([0, points.length - 1]);
  const spans: [number, number][] = [[0, points.length - 1]];
  for (let span = spans.pop(); span; span = spans.pop()) {
    const [from, to] = span;
    const start = points[from];
    const end = points[to];
    if (!start || !end) continue;
    let far = slack;
    let at = -1;
    for (let index = from + 1; index < to; index += 1) {
      const distance = awayFrom(points[index] ?? start, start, end);
      if (distance <= far) continue;
      far = distance;
      at = index;
    }
    if (at < 0) continue;
    kept.add(at);
    spans.push([from, at], [at, to]);
  }
  return points.filter((_, index) => kept.has(index));
}

export function drawnStroke(points: readonly (readonly [number, number])[]): VideoMarkStroke {
  const inside = points.map(([x, y]): VideoMarkPoint => [clean(x), clean(y)]);
  let slack = 0.0008;
  let stroke = withoutExtra(inside, slack);
  while (stroke.length > videoMarkLimits.points) {
    slack *= 1.6;
    stroke = withoutExtra(inside, slack);
  }
  return stroke;
}

export function videoMarkBox(mark: VideoMark): VideoMarkBox | null {
  const points = mark.flat();
  if (points.length === 0) return null;
  const across = points.map(([x]) => x);
  const down = points.map(([, y]) => y);
  return { left: Math.min(...across), top: Math.min(...down), right: Math.max(...across), bottom: Math.max(...down) };
}

const percent = (value: number) => `${Math.round(value * 100)}%`;

export function videoMarkArea(mark: VideoMark): string | null {
  const box = videoMarkBox(mark);
  if (!box) return null;
  if (box.right - box.left < 0.01 && box.bottom - box.top < 0.01) {
    return `the point x ${percent(box.left)}, y ${percent(box.top)} of the canvas`;
  }
  return `x ${percent(box.left)} to ${percent(box.right)}, y ${percent(box.top)} to ${percent(box.bottom)} of the canvas`;
}

export function videoMomentTarget(seconds: number, mark: VideoMark): string {
  const area = videoMarkArea(mark);
  const moment = `${Math.round(seconds * 10) / 10} s into the scene`;
  return area ? `${moment}, drawn over ${area}` : moment;
}
