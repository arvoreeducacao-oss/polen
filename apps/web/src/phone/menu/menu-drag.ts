import { hasPageBehind } from "../back-guard.tsx";
import { speedOf, type Touch as Moment } from "../stops.ts";
import { settlesOpen, slidePath, type MenuParts, type MenuSlide, type SlidePath } from "./menu-slide.ts";

const screenEdge = 24;
const backEdge = 16;
const tapMs = 400;
const writes = "input, textarea, select, [contenteditable]";
const ownsTouch = ".glass-dock";

type Drag = {
  id: number;
  x: number;
  y: number;
  at: number;
  path: SlidePath;
  place: number;
  origin: number;
  moments: Moment[];
  tapped: HTMLElement | null;
};

export function scrollsSideways(from: Element, within: Element): boolean {
  for (let element: Element | null = from; element && element !== within; element = element.parentElement) {
    if (element.scrollWidth <= element.clientWidth + 1) continue;
    if (/auto|scroll/.test(getComputedStyle(element).overflowX)) return true;
  }
  return false;
}

export function listenForDrags({
  page,
  under,
  slide,
  isOpen,
  mayOpen,
  onGrab,
  onSettled,
}: Pick<MenuParts, "page" | "under"> & {
  slide: MenuSlide;
  isOpen: () => boolean;
  mayOpen: () => boolean;
  onGrab: () => void;
  onSettled: (open: boolean) => void;
}): () => void {
  let drag: Drag | null = null;

  const start = (event: TouchEvent) => {
    const touch = event.touches[0];
    const target = event.target;
    drag = null;
    if (!touch || event.touches.length > 1 || !(target instanceof Element)) return;
    if (!isOpen() && !mayOpen()) return;
    if (target.closest(writes)) return;
    const { clientX, clientY } = touch;
    if (clientX > screenEdge && (target.closest(ownsTouch) || scrollsSideways(target, page))) return;
    const wouldGoBack = clientX <= backEdge && event.cancelable && hasPageBehind(window.history.state);
    if (wouldGoBack) event.preventDefault();
    drag = {
      id: touch.identifier,
      x: clientX,
      y: clientY,
      at: event.timeStamp,
      path: "still",
      place: 0,
      origin: 0,
      moments: [],
      tapped: wouldGoBack ? target.closest<HTMLElement>("a, button") : null,
    };
  };

  const letGo = () => {
    const last = drag;
    drag = null;
    if (last?.path === "slide") slide.settle(isOpen());
  };

  const move = (event: TouchEvent) => {
    if (!drag || drag.path === "other") return;
    const touch = [...event.changedTouches].find(({ identifier }) => identifier === drag?.id);
    if (event.touches.length > 1) return letGo();
    if (!touch) return;
    const dx = touch.clientX - drag.x;
    if (drag.path === "still") {
      const path = slidePath({ dx, dy: touch.clientY - drag.y, open: isOpen() });
      if (path === "still") return;
      const rowSwipes =
        drag.x > screenEdge && event.target instanceof Element && event.target.closest("[data-swipe]") !== null;
      drag.path = rowSwipes || !event.cancelable ? "other" : path;
      if (drag.path === "other") return;
      onGrab();
      drag.origin = slide.hold() - dx;
    }
    event.preventDefault();
    drag.place = drag.origin + dx;
    drag.moments.push({ place: touch.clientX, at: event.timeStamp });
    slide.follow(drag.place);
  };

  const end = (event: TouchEvent) => {
    const last = drag;
    drag = null;
    if (!last) return;
    if (last.path === "still" && event.timeStamp - last.at < tapMs) last.tapped?.click();
    if (last.path !== "slide") return;
    const speed = speedOf(last.moments);
    const open = settlesOpen({ at: last.place, width: slide.width(), speed });
    slide.settle(open, speed);
    onSettled(open);
  };

  for (const part of [page, under]) {
    part.addEventListener("touchstart", start, { passive: false });
    part.addEventListener("touchmove", move, { passive: false });
    part.addEventListener("touchend", end);
    part.addEventListener("touchcancel", letGo);
  }
  return () => {
    for (const part of [page, under]) {
      part.removeEventListener("touchstart", start);
      part.removeEventListener("touchmove", move);
      part.removeEventListener("touchend", end);
      part.removeEventListener("touchcancel", letGo);
    }
  };
}
