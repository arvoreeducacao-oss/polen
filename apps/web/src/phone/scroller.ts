import { useLayoutEffect } from "react";

const kept = new Map<string, number>();

export function phoneScroller(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-ph-scroll]");
}

export function keepNumber(key: string, value: number): void {
  kept.set(key, value);
}

export function keptNumber(key: string, fallback: number): number {
  return kept.get(key) ?? fallback;
}

export function useKeptScroll(key: string, ready: boolean): void {
  useLayoutEffect(() => {
    const scroller = phoneScroller();
    if (!ready || !scroller) return;
    scroller.scrollTop = keptNumber(key, 0);
    const remember = () => keepNumber(key, scroller.scrollTop);
    scroller.addEventListener("scroll", remember, { passive: true });
    return () => scroller.removeEventListener("scroll", remember);
  }, [key, ready]);
}
