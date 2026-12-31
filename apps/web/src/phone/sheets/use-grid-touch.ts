import type { FUniver } from "@univerjs/core/facade";
import { useEffect, useRef, type RefObject } from "react";
import { gridOf } from "../../screens/work/editable/spreadsheet/sheet-cell-boxes.ts";
import { readScroll } from "../../screens/work/editable/spreadsheet/sheet-scroll.ts";
import type { Point } from "../zoom-view.ts";
import { activeSheet, scrollGrid, shapeOf } from "./grid.ts";
import { pullAt, spotAt, type GridSpot } from "./grid-spot.ts";
import { glideStep, gridTouch } from "./grid-touch.ts";

export type GridActions = {
  onTap: (spot: GridSpot) => void;
  onTwice: (spot: GridSpot) => void;
  onHold: (spot: GridSpot) => void;
  onMark: (spot: GridSpot) => void;
};

const firstZoom = 1.25;
const smallestZoom = 0.5;
const largestZoom = 3;
const twiceMs = 340;
const longestStep = 40;

const isFinger = (event: PointerEvent) => event.pointerType !== "mouse" && event.target instanceof HTMLCanvasElement;

function sameSpot(one: GridSpot, other: GridSpot): boolean {
  return one.row === other.row && one.column === other.column;
}

export function useGridZoom(api: FUniver, selection: unknown): RefObject<number> {
  const zoom = useRef(firstZoom);
  useEffect(() => {
    const keep = () => {
      const sheet = activeSheet(api);
      if (sheet && Math.abs(sheet.getZoom() - zoom.current) > 0.001) sheet.zoom(zoom.current);
    };
    keep();
    const subscriptions = [
      api.addEvent(api.Event.ActiveSheetChanged, keep),
      api.addEvent(api.Event.LifeCycleChanged, keep),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.dispose();
    };
  }, [api, selection]);
  return zoom;
}

export function useGridTouch({
  api,
  host,
  strip,
  zoom,
  actions,
}: {
  api: FUniver;
  host: RefObject<HTMLDivElement | null>;
  strip: RefObject<HTMLDivElement | null>;
  zoom: RefObject<number>;
  actions: GridActions;
}): void {
  const latest = useRef(actions);
  latest.current = actions;

  useEffect(() => {
    const node = host.current;
    if (!node) return;
    let moving = { x: 0, y: 0 };
    let pinched: { factor: number; from: Point; to: Point } | null = null;
    let frame = 0;
    let gliding = 0;
    let pulling = 0;
    let marked: { from: Point; at: Point } | null = null;
    let tapped: { spot: GridSpot; ms: number } | null = null;
    let twice: GridSpot | null = null;

    const onGrid = (event: PointerEvent): Point => {
      const { left, top } = node.getBoundingClientRect();
      const grid = gridOf(api, node);
      return { x: event.clientX - left - (grid?.shiftX ?? 0), y: event.clientY - top - (grid?.shiftY ?? 0) };
    };
    const spotOf = (at: Point): GridSpot | null => {
      const grid = gridOf(api, node);
      return grid ? spotAt(at, shapeOf(grid)) : null;
    };
    const flush = () => {
      frame = 0;
      if (pinched) {
        const sheet = activeSheet(api);
        const before = sheet?.getZoom() || 1;
        const after = Math.min(largestZoom, Math.max(smallestZoom, before * pinched.factor));
        const { from, to } = pinched;
        pinched = null;
        if (sheet && Math.abs(after - before) > 0.001) {
          zoom.current = after;
          sheet.zoom(after);
        }
        moving = {
          x: moving.x + (from.x / before) * after - to.x,
          y: moving.y + (from.y / before) * after - to.y,
        };
      }
      const by = moving;
      moving = { x: 0, y: 0 };
      scrollGrid(api, by);
    };
    const later = () => {
      if (frame === 0) frame = requestAnimationFrame(flush);
    };
    const rest = (): boolean => {
      const was = gliding !== 0;
      cancelAnimationFrame(gliding);
      gliding = 0;
      return was;
    };
    const glide = (first: Point) => {
      let speed = first;
      let before = performance.now();
      let place = "";
      let pushed = false;
      const next = (now: number) => {
        const step = glideStep(speed, Math.min(longestStep, Math.max(1, now - before)));
        const sheet = activeSheet(api);
        const at = JSON.stringify(sheet ? readScroll(sheet) : null);
        if (!step || (pushed && place === at)) {
          gliding = 0;
          return;
        }
        place = at;
        before = now;
        speed = step.speed;
        pushed = Math.hypot(step.by.x, step.by.y) >= 1;
        scrollGrid(api, step.by);
        gliding = requestAnimationFrame(next);
      };
      gliding = requestAnimationFrame(next);
    };
    const pull = (before: number) => (now: number) => {
      const grid = gridOf(api, node);
      if (!marked || !grid) return;
      const { view } = grid;
      const covered = strip.current
        ? Math.max(0, node.getBoundingClientRect().bottom - strip.current.getBoundingClientRect().top)
        : 0;
      const ms = Math.min(longestStep, now - before);
      const toward = (way: number, moved: number) => (Math.sign(way) === Math.sign(moved) ? way * ms : 0);
      const by = {
        x: toward(
          pullAt(marked.at.x, { from: view.frozenRight * grid.zoom, to: view.width * grid.zoom }),
          marked.at.x - marked.from.x,
        ),
        y: toward(
          pullAt(marked.at.y, { from: view.frozenBottom * grid.zoom, to: view.height * grid.zoom - covered }),
          marked.at.y - marked.from.y,
        ),
      };
      if (by.x !== 0 || by.y !== 0) {
        scrollGrid(api, by);
        latest.current.onMark(spotAt(marked.at, shapeOf(grid)));
      }
      pulling = requestAnimationFrame(pull(now));
    };

    const touches = gridTouch({
      onRest: rest,
      onTap: (at) => {
        const spot = spotOf(at);
        if (!spot) return;
        const now = performance.now();
        if (tapped && now - tapped.ms < twiceMs && sameSpot(tapped.spot, spot)) {
          tapped = null;
          twice = spot;
          return;
        }
        tapped = { spot, ms: now };
        latest.current.onTap(spot);
      },
      onPan: (by) => {
        moving = { x: moving.x + by.x, y: moving.y + by.y };
        later();
      },
      onGlide: glide,
      onPinch: ({ factor, from, to }) => {
        pinched = pinched ? { factor: pinched.factor * factor, from: pinched.from, to } : { factor, from, to };
        later();
      },
      onHold: (at) => {
        const spot = spotOf(at);
        if (!spot) return;
        marked = { from: at, at };
        latest.current.onHold(spot);
        pulling = requestAnimationFrame(pull(performance.now()));
      },
      onMark: (at) => {
        const spot = spotOf(at);
        if (!marked || !spot) return;
        marked = { from: marked.from, at };
        latest.current.onMark(spot);
      },
      onMarked: () => {
        marked = null;
        cancelAnimationFrame(pulling);
      },
    });

    const keep = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const down = (event: PointerEvent) => {
      if (!isFinger(event)) return;
      keep(event);
      touches.down(event.pointerId, onGrid(event), event.timeStamp);
    };
    const move = (event: PointerEvent) => {
      if (!isFinger(event)) return;
      keep(event);
      touches.move(event.pointerId, onGrid(event), event.timeStamp);
    };
    const up = (event: PointerEvent) => {
      if (!isFinger(event)) return;
      keep(event);
      touches.up(event.pointerId, event.timeStamp);
    };
    const cancel = (event: PointerEvent) => {
      if (!isFinger(event)) return;
      keep(event);
      touches.cancel(event.pointerId);
    };
    const touch = (event: TouchEvent) => {
      if (!(event.target instanceof HTMLCanvasElement)) return;
      keep(event);
      if (event.type !== "touchend" || !twice) return;
      const spot = twice;
      twice = null;
      latest.current.onTwice(spot);
    };
    const still = (event: Event) => event.preventDefault();
    const early = { capture: true, passive: false } as const;
    node.addEventListener("pointerdown", down, early);
    node.addEventListener("pointermove", move, early);
    node.addEventListener("pointerup", up, early);
    node.addEventListener("pointercancel", cancel, early);
    node.addEventListener("touchstart", touch, early);
    node.addEventListener("touchmove", touch, early);
    node.addEventListener("touchend", touch, early);
    node.addEventListener("contextmenu", still, early);
    return () => {
      touches.stop();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(gliding);
      cancelAnimationFrame(pulling);
      node.removeEventListener("pointerdown", down, early);
      node.removeEventListener("pointermove", move, early);
      node.removeEventListener("pointerup", up, early);
      node.removeEventListener("pointercancel", cancel, early);
      node.removeEventListener("touchstart", touch, early);
      node.removeEventListener("touchmove", touch, early);
      node.removeEventListener("touchend", touch, early);
      node.removeEventListener("contextmenu", still, early);
    };
  }, [api, host, strip, zoom]);
}
