import { useEffect } from "react";

const smallestKeyboard = 120;
const closingMs = 700;

export function keyboardShown(input: { tallest: number; height: number; typing: boolean }): boolean {
  return input.typing && input.tallest - input.height > smallestKeyboard;
}

export function roomHeight(input: { tallest: number; height: number; typing: boolean; closing: boolean }): number {
  return Math.round(input.closing && !input.typing ? input.tallest : input.height);
}

function isTyping(): boolean {
  const active = document.activeElement;
  return (
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLInputElement && !["checkbox", "radio", "button", "file", "range"].includes(active.type)) ||
    (active instanceof HTMLElement && active.isContentEditable)
  );
}

export function useKeyboardRoom(on: boolean): void {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!on || !viewport) return;
    const root = document.documentElement;
    let width = viewport.width;
    let tallest = Math.max(viewport.height, window.innerHeight);
    let closing = false;
    let timer = 0;
    const measure = () => {
      if (Math.abs(viewport.scale - 1) > 0.01) return;
      if (viewport.width !== width) {
        width = viewport.width;
        tallest = viewport.height;
      }
      tallest = Math.max(tallest, viewport.height);
      const { height } = viewport;
      const typing = isTyping();
      const shown = keyboardShown({ tallest, height, typing });
      root.style.setProperty("--ph-height", `${roomHeight({ tallest, height, typing, closing })}px`);
      if (shown) root.dataset.keyboard = "open";
      else delete root.dataset.keyboard;
      if (shown && (viewport.offsetTop > 0 || window.scrollY > 0)) window.scrollTo(0, 0);
    };
    const leave = () => {
      if (root.dataset.keyboard === "open" && !isTyping()) {
        closing = true;
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          closing = false;
          measure();
        }, closingMs);
      }
      measure();
    };
    measure();
    viewport.addEventListener("resize", measure);
    viewport.addEventListener("scroll", measure);
    document.addEventListener("focusin", measure);
    document.addEventListener("focusout", leave);
    return () => {
      viewport.removeEventListener("resize", measure);
      viewport.removeEventListener("scroll", measure);
      document.removeEventListener("focusin", measure);
      document.removeEventListener("focusout", leave);
      window.clearTimeout(timer);
      root.style.removeProperty("--ph-height");
      delete root.dataset.keyboard;
    };
  }, [on]);
}
