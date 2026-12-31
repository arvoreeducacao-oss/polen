import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import {
  dragged,
  openingView,
  pagePoint,
  pinched,
  revealed,
  type PageView,
  type Point,
  type Size,
} from "./page-view.ts";
import { apart, middle } from "../zoom-view.ts";

const tapSlack = 10;
const longestTapMs = 500;

type Press = { at: number; from: Point; moving: boolean };

export function usePageTouch({
  area,
  onTap,
  onScroll,
}: {
  area: RefObject<HTMLElement | null>;
  onTap: (point: Point) => void;
  onScroll: (distance: number) => void;
}) {
  const [view, setView] = useState<PageView | null>(null);
  const shown = useRef<PageView | null>(null);
  const size = useRef<Size>({ width: 0, height: 0 });
  const tapped = useRef<Point | null>(null);
  const fingers = useRef(new Map<number, Point>());
  const press = useRef<Press | null>(null);

  const show = useCallback((next: PageView) => {
    shown.current = next;
    setView(next);
  }, []);

  useEffect(() => {
    const element = area.current;
    if (!element) return;
    const measure = () => {
      const next = { width: element.clientWidth, height: element.clientHeight };
      if (next.width === 0 || next.height === 0) return;
      size.current = next;
      show(shown.current ? revealed(shown.current, tapped.current ?? { x: 0, y: 0 }, next) : openingView(next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [area, show]);

  const placeOf = (event: PointerEvent<HTMLElement>): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  const letGo = (event: PointerEvent<HTMLElement>) => {
    fingers.current.delete(event.pointerId);
  };

  return {
    view,
    touch: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        const at = placeOf(event);
        fingers.current.set(event.pointerId, at);
        event.currentTarget.setPointerCapture(event.pointerId);
        press.current = fingers.current.size === 1 ? { at: event.timeStamp, from: at, moving: false } : null;
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const before = fingers.current.get(event.pointerId);
        const current = shown.current;
        if (!before || !current) return;
        const now = placeOf(event);
        const other = [...fingers.current].find(([id]) => id !== event.pointerId)?.[1];
        if (other) {
          fingers.current.set(event.pointerId, now);
          show(
            pinched(
              current,
              {
                factor: apart(now, other) / apart(before, other),
                from: middle(before, other),
                to: middle(now, other),
              },
              size.current,
            ),
          );
          return;
        }
        const held = press.current;
        if (held && !held.moving && apart(now, held.from) < tapSlack) return;
        if (held) held.moving = true;
        fingers.current.set(event.pointerId, now);
        const next = dragged(current, { x: now.x - before.x, y: now.y - before.y }, size.current);
        show(next.view);
        if (next.left !== 0) onScroll(-next.left / next.view.scale);
      },
      onPointerUp: (event: PointerEvent<HTMLElement>) => {
        letGo(event);
        const held = press.current;
        press.current = null;
        if (!held || held.moving || !shown.current || event.timeStamp - held.at > longestTapMs) return;
        tapped.current = pagePoint(shown.current, held.from);
        onTap(tapped.current);
      },
      onPointerCancel: (event: PointerEvent<HTMLElement>) => {
        letGo(event);
        press.current = null;
      },
    },
  };
}
