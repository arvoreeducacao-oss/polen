import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

export type Toast = { id: number; text: string; action?: { label: string; run: () => void } };

const shownMs = 5_000;
const shownWithActionMs = 8_000;

let current: Toast | null = null;
let lastId = 0;
const listeners = new Set<() => void>();

function publish(next: Toast | null): void {
  current = next;
  for (const listener of listeners) listener();
}

export function showToast(toast: Omit<Toast, "id">): void {
  lastId += 1;
  publish({ ...toast, id: lastId });
}

export function hideToast(id: number): void {
  if (current?.id === id) publish(null);
}

export function shownToast(): Toast | null {
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function ToastHost() {
  const toast = useSyncExternalStore(subscribe, shownToast, () => null);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => hideToast(toast.id), toast.action ? shownWithActionMs : shownMs);
    return () => window.clearTimeout(timer);
  }, [toast]);
  return createPortal(
    <div className="ph-toasts" role="status" aria-live="polite">
      {toast ? (
        <div key={toast.id} className="ph-toast ph-glass">
          <span className="ph-grow">{toast.text}</span>
          {toast.action ? (
            <button
              type="button"
              className="ph-toast-action"
              onClick={() => {
                hideToast(toast.id);
                toast.action?.run();
              }}
            >
              {toast.action.label}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
