import { useEffect, useState } from "react";
import { insideRoot } from "./floating-place.ts";

const exitMs = 140;

export function usePresence(open: boolean): { mounted: boolean; state: "open" | "closed" } {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);

  useEffect(() => {
    if (open || !mounted) return;
    const timer = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(timer);
  }, [open, mounted]);

  return { mounted: mounted || open, state: open ? "open" : "closed" };
}

export function useDismiss(open: boolean, root: { current: HTMLElement | null }, onDismiss: () => void): void {
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (root.current && !insideRoot(root.current, event.target)) onDismiss();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onDismiss();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, root, onDismiss]);
}
