import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { apart, middle, type Point, type Size, type ZoomView } from "../zoom-view.ts";
import {
  fitted,
  keptPicture,
  pinchedPicture,
  slideAxis,
  slideEnd,
  tappedTwice,
  wholePicture,
  type PictureEnd,
  type PictureStep,
} from "./picture-view.ts";

const slack = 10;
const twiceWithin = 300;
const twiceNear = 28;
const longestTapMs = 400;

type Hold = { at: number; from: Point; axis: "side" | "down" | "pan" | null };

export type PictureTouch = {
  size: Size | null;
  view: ZoomView | null;
  slid: Point;
  held: boolean;
};

const still: Point = { x: 0, y: 0 };

export function usePictureTouch({
  area,
  natural,
  steps,
  onEnd,
}: {
  area: RefObject<HTMLElement | null>;
  natural: Size | null;
  steps: Readonly<Record<PictureStep, boolean>>;
  onEnd: (end: Exclude<PictureEnd, "stay">) => void;
}) {
  const [shown, setShown] = useState<PictureTouch>({ size: null, view: null, slid: still, held: false });
  const now = useRef(shown);
  const room = useRef<Size>({ width: 0, height: 0 });
  const fingers = useRef(new Map<number, Point>());
  const hold = useRef<Hold | null>(null);
  const tapped = useRef<{ at: number; place: Point } | null>(null);

  const show = useCallback((next: Partial<PictureTouch>) => {
    now.current = { ...now.current, ...next };
    setShown(now.current);
  }, []);

  useEffect(() => {
    const element = area.current;
    if (!element || !natural) return;
    const measure = () => {
      const next = { width: element.clientWidth, height: element.clientHeight };
      if (next.width === 0 || next.height === 0) return;
      room.current = next;
      const size = fitted(natural, next);
      const { view } = now.current;
      show({ size, view: view && view.scale > 1 ? keptPicture(view, size, next) : wholePicture(size, next) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [area, natural, show]);

  const placeOf = (event: PointerEvent<HTMLElement>): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  const slide = (from: Hold, to: Point) => {
    const moved = { x: to.x - from.from.x, y: to.y - from.from.y };
    if (from.axis === "side") {
      const open = steps[moved.x > 0 ? "before" : "after"];
      show({ slid: { x: open ? moved.x : moved.x / 3, y: 0 } });
    } else show({ slid: { x: moved.x / 2, y: Math.max(0, moved.y) } });
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const before = fingers.current.get(event.pointerId);
    const { size, view } = now.current;
    if (!before || !size || !view) return;
    const at = placeOf(event);
    const other = [...fingers.current].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      fingers.current.set(event.pointerId, at);
      const pinch = {
        factor: apart(at, other) / apart(before, other),
        from: middle(before, other),
        to: middle(at, other),
      };
      return show({ view: pinchedPicture(view, pinch, size, room.current), slid: still });
    }
    const from = hold.current;
    if (from && from.axis === null) {
      const moved = { x: at.x - from.from.x, y: at.y - from.from.y };
      const axis = slideAxis(moved, slack);
      if (view.scale > 1) from.axis = Math.hypot(moved.x, moved.y) < slack ? null : "pan";
      else from.axis = axis;
      if (from.axis === null) return;
    }
    fingers.current.set(event.pointerId, at);
    if (from && from.axis !== "pan" && from.axis !== null) return slide(from, at);
    if (view.scale > 1)
      show({
        view: keptPicture({ ...view, x: view.x + at.x - before.x, y: view.y + at.y - before.y }, size, room.current),
      });
  };

  const onPointerUp = (event: PointerEvent<HTMLElement>) => {
    const at = placeOf(event);
    const from = hold.current;
    fingers.current.delete(event.pointerId);
    if (fingers.current.size > 0) return;
    hold.current = null;
    const { size, view } = now.current;
    if (!from || !size || !view) return show({ held: false, slid: still });
    const ms = event.timeStamp - from.at;
    if (from.axis === "side" || from.axis === "down") {
      const moved = from.axis === "side" ? at.x - from.from.x : at.y - from.from.y;
      const end = slideEnd({ axis: from.axis, moved, ms, width: room.current.width, steps });
      if (end === "stay") return show({ held: false, slid: still });
      show({
        held: false,
        slid: end === "close" ? { x: 0, y: room.current.height } : { x: Math.sign(moved) * room.current.width, y: 0 },
      });
      return onEnd(end);
    }
    show({ held: false });
    if (from.axis === "pan" || ms > longestTapMs) return;
    const last = tapped.current;
    if (last && event.timeStamp - last.at < twiceWithin && apart(last.place, at) < twiceNear) {
      tapped.current = null;
      show({ view: tappedTwice(view, at, size, room.current) });
    } else tapped.current = { at: event.timeStamp, place: at };
  };

  return {
    ...shown,
    touch: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        const at = placeOf(event);
        fingers.current.set(event.pointerId, at);
        event.currentTarget.setPointerCapture(event.pointerId);
        hold.current = fingers.current.size === 1 ? { at: event.timeStamp, from: at, axis: null } : null;
        show({ held: true });
      },
      onPointerMove,
      onPointerUp,
      onPointerCancel: (event: PointerEvent<HTMLElement>) => {
        fingers.current.delete(event.pointerId);
        hold.current = null;
        show({ held: fingers.current.size > 0, slid: still });
      },
    },
  };
}
