import { useSyncExternalStore } from "react";
import type { LiveViewState } from "@polen/shared";

export type PendingLiveViewState = LiveViewState & { title: string };

const pending = new Map<string, PendingLiveViewState>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function noteLiveViewState(conversationId: string, view: PendingLiveViewState): void {
  pending.set(conversationId, view);
  notify();
}

export function clearLiveViewState(conversationId: string, viewId?: string): void {
  const current = pending.get(conversationId);
  if (!current || (viewId !== undefined && current.viewId !== viewId)) return;
  pending.delete(conversationId);
  notify();
}

export function pendingLiveViewState(conversationId: string): PendingLiveViewState | null {
  return pending.get(conversationId) ?? null;
}

export function usePendingLiveViewState(conversationId: string): PendingLiveViewState | null {
  return useSyncExternalStore(subscribe, () => pendingLiveViewState(conversationId));
}

export function sentLiveViewState(view: PendingLiveViewState): LiveViewState {
  return {
    messageId: view.messageId,
    viewId: view.viewId,
    label: view.label,
    ...(view.state ? { state: view.state } : {}),
  };
}
