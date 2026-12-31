import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from "react";
import { halfOf, nextStop, speedOf, type Stop, type Touch } from "./stops.ts";
import { feel } from "./touch.ts";

const leaveMs = 180;
const dragStarts = 6;

type Dragging = { id: number; from: number; height: number; moving: boolean; touches: Touch[] };

export type Stops = {
  stop: Stop;
  leaving: boolean;
  turn: () => void;
  settleAt: (stop: Stop) => void;
  close: () => void;
  drag: {
    onPointerDown: (event: PointerEvent<HTMLElement>) => void;
    onPointerMove: (event: PointerEvent<HTMLElement>) => void;
    onPointerUp: (event: PointerEvent<HTMLElement>) => void;
    onPointerCancel: () => void;
  };
};

export function useStops({
  root,
  first,
  halfAtLeast,
  holds,
  onClose,
}: {
  root: RefObject<HTMLElement | null>;
  first: Stop;
  halfAtLeast?: number;
  holds?: () => boolean;
  onClose: () => void;
}): Stops {
  const dragging = useRef<Dragging | null>(null);
  const latest = useRef({ onClose, holds });
  const [stop, setStop] = useState<Stop>(first);
  const [leaving, setLeaving] = useState(false);
  const close = useCallback(() => setLeaving(true), []);
  useEffect(() => {
    latest.current = { onClose, holds };
  });
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => latest.current.onClose(), leaveMs);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  const settle = useCallback(() => {
    dragging.current = null;
    const element = root.current;
    if (!element) return;
    delete element.dataset.dragging;
    element.style.height = "";
    element.style.transform = "";
  }, [root]);

  return useMemo<Stops>(() => {
    const whole = (element: HTMLElement) => element.parentElement?.clientHeight ?? window.innerHeight;
    const least = (element: HTMLElement, drag: Dragging) =>
      stop === "half" ? drag.height : Math.min(drag.height, halfOf(whole(element), halfAtLeast));
    const heightAt = (drag: Dragging, y: number) => drag.height + drag.from - y;
    return {
      stop,
      leaving,
      close,
      settleAt: setStop,
      turn: () => {
        feel("tap");
        setStop(stop === "half" ? "full" : "half");
      },
      drag: {
        onPointerDown: (event) => {
          const element = root.current;
          if (!element || !event.isPrimary) return;
          dragging.current = {
            id: event.pointerId,
            from: event.clientY,
            height: element.offsetHeight,
            moving: false,
            touches: [{ place: event.clientY, at: event.timeStamp }],
          };
        },
        onPointerMove: (event) => {
          const element = root.current;
          const drag = dragging.current;
          if (!element || drag?.id !== event.pointerId) return;
          drag.touches.push({ place: event.clientY, at: event.timeStamp });
          if (!drag.moving) {
            if (Math.abs(event.clientY - drag.from) < dragStarts) return;
            drag.moving = true;
            element.dataset.dragging = "true";
            event.currentTarget.setPointerCapture(event.pointerId);
          }
          const height = heightAt(drag, event.clientY);
          const lowest = least(element, drag);
          element.style.height = `${Math.max(height, lowest)}px`;
          element.style.transform = `translateY(${Math.max(lowest - height, 0)}px)`;
        },
        onPointerUp: (event) => {
          const element = root.current;
          const drag = dragging.current;
          if (!element || !drag?.moving || drag.id !== event.pointerId) return settle();
          drag.touches.push({ place: event.clientY, at: event.timeStamp });
          const next = nextStop({
            height: heightAt(drag, event.clientY),
            half: least(element, drag),
            full: whole(element),
            speed: speedOf(drag.touches),
          });
          settle();
          if (next === "closed") {
            if (latest.current.holds?.()) return;
            return close();
          }
          if (next !== stop) feel("tap");
          setStop(next);
        },
        onPointerCancel: settle,
      },
    };
  }, [root, stop, leaving, halfAtLeast, close, settle]);
}
