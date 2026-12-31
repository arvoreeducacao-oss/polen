import { useSyncExternalStore } from "react";
import type { MessageSelection } from "@polen/shared";

type Flush = () => Promise<void>;
export type AskedText = { id: number; text: string };

const selections = new Map<string, MessageSelection>();
const asked = new Map<string, AskedText>();
const flushers = new Map<string, Set<Flush>>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let askedTexts = 0;

export function askAboutSelection(conversationId: string, selection: MessageSelection, text = ""): void {
  selections.set(conversationId, selection);
  if (text.trim()) asked.set(conversationId, { id: ++askedTexts, text: text.trim() });
  emit();
}

export function clearSelection(conversationId: string): void {
  if (!selections.delete(conversationId)) return;
  emit();
}

export function pendingSelection(conversationId: string): MessageSelection | null {
  return selections.get(conversationId) ?? null;
}

export function usePendingSelection(conversationId: string): MessageSelection | null {
  return useSyncExternalStore(subscribe, () => pendingSelection(conversationId));
}

export function useAskedText(conversationId: string): AskedText | null {
  return useSyncExternalStore(subscribe, () => asked.get(conversationId) ?? null);
}

export function takeAskedText(conversationId: string): void {
  if (asked.delete(conversationId)) emit();
}

export function registerFlush(conversationId: string, flush: Flush): () => void {
  const set = flushers.get(conversationId) ?? new Set<Flush>();
  set.add(flush);
  flushers.set(conversationId, set);
  return () => {
    set.delete(flush);
    if (set.size === 0) flushers.delete(conversationId);
  };
}

export async function flushEdits(conversationId: string): Promise<void> {
  const set = flushers.get(conversationId);
  if (!set) return;
  await Promise.allSettled([...set].map((flush) => flush()));
}
