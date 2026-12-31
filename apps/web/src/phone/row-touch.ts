import { useEffect, useRef, type MouseEvent, type PointerEvent } from "react";
import { announceItemHold, feel } from "./touch.ts";

export type SwipeSide = "left" | "right";

const holdMs = 420;
const slack = 8;
const screenEdge = 24;
const armedAt = 92;

export type TouchPath = "still" | "scroll" | "swipe";

export function touchPath(input: { dx: number; dy: number; startX: number; swipes: boolean | SwipeSide }): TouchPath {
  if (Math.hypot(input.dx, input.dy) <= slack) return "still";
  const sideways = Math.abs(input.dx) > Math.abs(input.dy) * 1.4;
  const swipes = typeof input.swipes === "boolean" ? input.swipes : (input.dx > 0 ? "right" : "left") === input.swipes;
  return swipes && sideways && input.startX > screenEdge ? "swipe" : "scroll";
}

export function armedSide(dx: number): SwipeSide | null {
  if (dx <= -armedAt) return "left";
  return dx >= armedAt ? "right" : null;
}

type Track = {
  id: number;
  x: number;
  y: number;
  path: TouchPath | "held";
  timer: number;
  armed: SwipeSide | null;
};

export function useRowTouch(options: {
  onHold?: (row: HTMLElement) => void;
  onSwipe?: (side: SwipeSide) => void;
  only?: SwipeSide;
}) {
  const track = useRef<Track | null>(null);
  const quiet = useRef(false);
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => () => window.clearTimeout(track.current?.timer), []);

  const settle = (row: HTMLElement) => {
    window.clearTimeout(track.current?.timer);
    track.current = null;
    row.style.removeProperty("--ph-slide");
    delete row.dataset.swipe;
    delete row.dataset.armed;
    delete row.dataset.pressed;
  };

  return {
    "data-holds": options.onHold ? "" : undefined,
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      quiet.current = false;
      if (event.pointerType === "mouse" || !event.isPrimary) return;
      const row = event.currentTarget;
      if (latest.current.onHold) announceItemHold();
      window.clearTimeout(track.current?.timer);
      const timer = window.setTimeout(() => {
        if (!latest.current.onHold || track.current?.path !== "still") return;
        track.current.path = "held";
        quiet.current = true;
        feel("hold");
        delete row.dataset.pressed;
        latest.current.onHold(row);
      }, holdMs);
      row.dataset.pressed = "true";
      track.current = { id: event.pointerId, x: event.clientX, y: event.clientY, path: "still", timer, armed: null };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const at = track.current;
      if (!at || at.id !== event.pointerId || at.path === "held" || at.path === "scroll") return;
      const row = event.currentTarget;
      const dx = event.clientX - at.x;
      if (at.path === "still") {
        at.path = touchPath({
          dx,
          dy: event.clientY - at.y,
          startX: at.x,
          swipes: latest.current.onSwipe !== undefined && (latest.current.only ?? true),
        });
        if (at.path === "still") return;
        window.clearTimeout(at.timer);
        delete row.dataset.pressed;
        if (at.path === "scroll") return;
        quiet.current = true;
        row.setPointerCapture(event.pointerId);
      }
      const side = dx < 0 ? "left" : "right";
      const slides = !latest.current.only || latest.current.only === side;
      row.style.setProperty("--ph-slide", `${slides ? Math.round(dx) : 0}px`);
      row.dataset.swipe = side;
      const armed = slides ? armedSide(dx) : null;
      if (armed !== at.armed) {
        at.armed = armed;
        if (armed) feel("pick");
      }
      if (armed) row.dataset.armed = "true";
      else delete row.dataset.armed;
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const at = track.current;
      const side = at?.id === event.pointerId && at.path === "swipe" ? at.armed : null;
      settle(event.currentTarget);
      if (side) latest.current.onSwipe?.(side);
    },
    onPointerCancel: (event: PointerEvent<HTMLElement>) => settle(event.currentTarget),
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      if (!quiet.current) return;
      quiet.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if (!latest.current.onHold) return;
      event.preventDefault();
      if (!quiet.current && track.current === null) latest.current.onHold(event.currentTarget);
    },
  };
}
