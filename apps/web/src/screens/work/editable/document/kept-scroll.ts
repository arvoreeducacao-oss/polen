import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

const longestRestoreFrames = 40;
const takeoverEvents = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

type Kept = { scroller: Element; top: number };

export function useKeptScroll(host: RefObject<HTMLElement | null>, shown: unknown): void {
  const kept = useRef<Kept | null>(null);
  const restoring = useRef(false);

  useEffect(() => {
    const remember = (event: Event) => {
      const scroller = event.target;
      const text = host.current?.querySelector(".bn-editor");
      if (restoring.current || !text || !(scroller instanceof Element) || !scroller.contains(text)) return;
      kept.current = { scroller, top: scroller.scrollTop };
    };
    document.addEventListener("scroll", remember, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", remember, { capture: true });
  }, [host]);

  useLayoutEffect(() => {
    const wanted = kept.current;
    if (!wanted || wanted.top === 0) return;
    const { scroller, top } = wanted;
    let frames = 0;
    let frame = 0;
    const stop = () => {
      cancelAnimationFrame(frame);
      restoring.current = false;
      for (const name of takeoverEvents) window.removeEventListener(name, stop, { capture: true });
    };
    const restore = () => {
      if (scroller.scrollTop < top) scroller.scrollTop = top;
      frames += 1;
      if (!scroller.isConnected || frames > longestRestoreFrames) stop();
      else frame = requestAnimationFrame(restore);
    };
    restoring.current = true;
    for (const name of takeoverEvents) window.addEventListener(name, stop, { capture: true, passive: true });
    restore();
    return stop;
  }, [shown]);
}
