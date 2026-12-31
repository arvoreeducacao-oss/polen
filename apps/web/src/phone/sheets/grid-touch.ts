import { apart, middle, type Point } from "../zoom-view.ts";

export type GridTouches = {
  onRest: () => boolean;
  onTap: (at: Point) => void;
  onPan: (by: Point) => void;
  onGlide: (speed: Point) => void;
  onPinch: (pinch: { factor: number; from: Point; to: Point }) => void;
  onHold: (at: Point) => void;
  onMark: (at: Point) => void;
  onMarked: () => void;
};

type Mode = "none" | "press" | "caught" | "pan" | "pinch" | "mark";
type Axis = "x" | "y" | "both";

const slack = 9;
const straight = 2.2;
const holdMs = 380;
const recentMs = 90;
const slowest = 0.12;
const friction = 0.9975;
const stopped = 0.02;

export function axisOf(moved: Point): Axis {
  const x = Math.abs(moved.x);
  const y = Math.abs(moved.y);
  if (y > x * straight) return "y";
  return x > y * straight ? "x" : "both";
}

function along(by: Point, axis: Axis): Point {
  return { x: axis === "y" ? 0 : by.x, y: axis === "x" ? 0 : by.y };
}

export function glideStep(speed: Point, ms: number): { by: Point; speed: Point } | null {
  if (Math.hypot(speed.x, speed.y) < stopped) return null;
  const kept = friction ** ms;
  return { by: { x: speed.x * ms, y: speed.y * ms }, speed: { x: speed.x * kept, y: speed.y * kept } };
}

export function gridTouch(touches: GridTouches) {
  const fingers = new Map<number, Point>();
  let mode: Mode = "none";
  let axis: Axis = "both";
  let from: Point = { x: 0, y: 0 };
  let trail: { at: Point; ms: number }[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const drop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const speed = (ms: number): Point => {
    const recent = trail.filter((step) => ms - step.ms <= recentMs);
    const first = recent[0];
    const last = recent.at(-1);
    if (!first || !last || last.ms <= first.ms) return { x: 0, y: 0 };
    const took = last.ms - first.ms;
    return along({ x: (first.at.x - last.at.x) / took, y: (first.at.y - last.at.y) / took }, axis);
  };

  return {
    down(id: number, at: Point, ms: number) {
      const caught = touches.onRest();
      fingers.set(id, at);
      if (mode === "mark") return;
      drop();
      if (fingers.size > 1) {
        mode = "pinch";
        return;
      }
      mode = caught ? "caught" : "press";
      from = at;
      trail = [{ at, ms }];
      if (caught) return;
      timer = setTimeout(() => {
        mode = "mark";
        touches.onHold(at);
      }, holdMs);
    },
    move(id: number, at: Point, ms: number) {
      const before = fingers.get(id);
      if (!before) return;
      const other = [...fingers].find(([each]) => each !== id)?.[1];
      if (mode === "press" || mode === "caught") {
        const moved = { x: at.x - from.x, y: at.y - from.y };
        if (Math.hypot(moved.x, moved.y) < slack) return;
        drop();
        mode = "pan";
        axis = axisOf(moved);
        trail = [];
      } else if (mode === "pan") touches.onPan(along({ x: before.x - at.x, y: before.y - at.y }, axis));
      else if (mode === "mark") touches.onMark(at);
      else if (mode === "pinch" && other)
        touches.onPinch({
          factor: apart(at, other) / apart(before, other),
          from: middle(before, other),
          to: middle(at, other),
        });
      fingers.set(id, at);
      trail.push({ at, ms });
    },
    up(id: number, ms: number) {
      if (!fingers.delete(id)) return;
      drop();
      if (mode === "pinch" && fingers.size === 1) {
        mode = "pan";
        axis = "both";
        trail = [];
        return;
      }
      if (fingers.size > 0) return;
      const ended = mode;
      mode = "none";
      if (ended === "press") touches.onTap(from);
      else if (ended === "mark") touches.onMarked();
      else if (ended === "pan") {
        const left = speed(ms);
        if (Math.hypot(left.x, left.y) > slowest) touches.onGlide(left);
      }
    },
    cancel(id: number) {
      if (!fingers.delete(id)) return;
      drop();
      if (fingers.size > 0) return;
      const ended = mode;
      mode = "none";
      if (ended === "mark") touches.onMarked();
    },
    stop() {
      drop();
      fingers.clear();
      mode = "none";
    },
  };
}
