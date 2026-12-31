export type Touch = "tap" | "hold" | "pick" | "done" | "wrong";

declare global {
  interface Window {
    toolsAppHaptic?: (touch: Touch) => void;
  }
}

export const itemHoldEvent = "itemhold";

export function feel(touch: Touch): void {
  try {
    window.toolsAppHaptic?.(touch);
  } catch {
    return;
  }
}

export function announceItemHold(): void {
  window.dispatchEvent(new Event(itemHoldEvent));
}

export function touchKeyboard(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;
}
