import { useEffect, type RefObject } from "react";

const reachable =
  'a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])';

const layers: HTMLElement[] = [];

export function useFocusInside(open: boolean, panel: RefObject<HTMLElement | null>, onEscape: () => void): void {
  useEffect(() => {
    const root = panel.current;
    if (!open || !root) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!root.contains(document.activeElement)) {
      (root.querySelector<HTMLElement>("[data-first-focus]") ?? root).focus({ preventScroll: true });
    }
    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, panel]);

  useEffect(() => {
    const root = panel.current;
    if (!open || !root) return;
    layers.push(root);
    return () => {
      const at = layers.lastIndexOf(root);
      if (at >= 0) layers.splice(at, 1);
    };
  }, [open, panel]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      const root = panel.current;
      if (!root || layers.at(-1) !== root) return;
      if (event.key === "Escape") {
        event.stopPropagation();
        onEscape();
        return;
      }
      if (event.key !== "Tab") return;
      const stops = [...root.querySelectorAll<HTMLElement>(reachable)].filter(
        (item) => item.offsetParent !== null && !item.closest("[inert]"),
      );
      const first = stops[0];
      const last = stops.at(-1);
      if (!first || !last) {
        event.preventDefault();
        return;
      }
      const at = document.activeElement;
      if (event.shiftKey && (at === first || at === root)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && at === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, panel, onEscape]);
}
