import { useEffect, type RefObject } from "react";

const furthestTapPx = 10;
const longestTapMs = 400;

function pagePansToField(): boolean {
  return typeof CSS !== "undefined" && CSS.supports("-webkit-touch-callout", "none");
}

function liftForFocus(field: HTMLElement): void {
  field.style.transform = "translateY(-2000px)";
  requestAnimationFrame(() => {
    field.style.transform = "";
  });
}

export function isTap(tap: { dx: number; dy: number; ms: number }): boolean {
  return Math.hypot(tap.dx, tap.dy) <= furthestTapPx && tap.ms <= longestTapMs;
}

export function useQuietFocus(field: RefObject<HTMLTextAreaElement | null>): void {
  useEffect(() => {
    const area = field.current;
    if (!area || !pagePansToField()) return;
    let from: { x: number; y: number; at: number } | null = null;
    const start = (event: TouchEvent) => {
      const touch = event.touches[0];
      const fresh = touch && event.touches.length === 1 && document.activeElement !== area;
      from = fresh ? { x: touch.clientX, y: touch.clientY, at: event.timeStamp } : null;
    };
    const end = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      const began = from;
      from = null;
      if (!began || !touch || !event.cancelable) return;
      const tap = { dx: touch.clientX - began.x, dy: touch.clientY - began.y, ms: event.timeStamp - began.at };
      if (!isTap(tap)) return;
      event.preventDefault();
      liftForFocus(area);
      area.focus({ preventScroll: true });
      area.setSelectionRange(area.value.length, area.value.length);
    };
    const focused = () => liftForFocus(area);
    area.addEventListener("touchstart", start, { passive: true });
    area.addEventListener("touchend", end, { passive: false });
    area.addEventListener("focus", focused);
    return () => {
      area.removeEventListener("touchstart", start);
      area.removeEventListener("touchend", end);
      area.removeEventListener("focus", focused);
    };
  }, [field]);
}
