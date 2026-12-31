import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { prefersReducedMotion } from "../components/motion.tsx";

const atBottomSlack = 4;
const jumpButtonDistance = 160;
const scrollUpKeys = new Set(["ArrowUp", "PageUp", "Home"]);

function distanceFromBottom(element: HTMLElement): number {
  return element.scrollHeight - element.scrollTop - element.clientHeight;
}

export function useStickToBottom(
  scroller: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
  key: string | null,
  start: "bottom" | "top" = "bottom",
) {
  const starts = useRef(start);
  const stuck = useRef(true);
  const lastTop = useRef(0);
  const [away, setAway] = useState(false);

  const pin = useCallback(() => {
    const element = scroller.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
    lastTop.current = element.scrollTop;
  }, [scroller]);

  const scrollToBottom = useCallback(() => {
    const element = scroller.current;
    stuck.current = true;
    setAway(false);
    if (!element) return;
    element.scrollTo({ top: element.scrollHeight, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [scroller]);

  useEffect(() => {
    const element = scroller.current;
    const inner = content.current;
    if (!key || !element || !inner) return;
    stuck.current = starts.current === "bottom";
    setAway(!stuck.current && distanceFromBottom(element) > jumpButtonDistance);
    if (stuck.current) pin();
    let touchY = 0;
    const release = () => {
      stuck.current = false;
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) release();
    };
    const onTouchStart = (event: TouchEvent) => {
      touchY = event.touches[0]?.clientY ?? 0;
    };
    const onTouchMove = (event: TouchEvent) => {
      if ((event.touches[0]?.clientY ?? 0) > touchY) release();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (scrollUpKeys.has(event.key)) release();
    };
    const onScroll = () => {
      const distance = distanceFromBottom(element);
      if (distance <= atBottomSlack) stuck.current = true;
      else if (element.scrollTop < lastTop.current - 1) release();
      lastTop.current = element.scrollTop;
      setAway(!stuck.current && distance > jumpButtonDistance);
    };
    const observer = new ResizeObserver(() => {
      if (stuck.current) pin();
      else setAway(distanceFromBottom(element) > jumpButtonDistance);
    });
    observer.observe(inner);
    observer.observe(element);
    element.addEventListener("wheel", onWheel, { passive: true });
    element.addEventListener("touchstart", onTouchStart, { passive: true });
    element.addEventListener("touchmove", onTouchMove, { passive: true });
    element.addEventListener("keydown", onKeyDown);
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("touchstart", onTouchStart);
      element.removeEventListener("touchmove", onTouchMove);
      element.removeEventListener("keydown", onKeyDown);
      element.removeEventListener("scroll", onScroll);
    };
  }, [key, scroller, content, pin]);

  return { away, scrollToBottom };
}
