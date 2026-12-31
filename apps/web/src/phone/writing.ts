import { useSyncExternalStore } from "react";

export type Writing = { done: () => void };

let current: Writing | null = null;
const listeners = new Set<() => void>();

function publish(next: Writing | null): void {
  current = next;
  if (next) document.documentElement.dataset.writing = "";
  else delete document.documentElement.dataset.writing;
  for (const listener of listeners) listener();
}

export function holdWriting(writing: Writing): () => void {
  publish(writing);
  return () => {
    if (current === writing) publish(null);
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useWriting(): Writing | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}
