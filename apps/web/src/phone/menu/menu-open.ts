import { useSyncExternalStore } from "react";

let open = false;
const listeners = new Set<() => void>();

export function menuIsOpen(): boolean {
  return open;
}

export function setMenuOpen(next: boolean): void {
  if (next === open) return;
  open = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useMenuOpen(): boolean {
  return useSyncExternalStore(subscribe, menuIsOpen, () => false);
}
