import { useEffect, useRef } from "react";
import { NavigationType, useBlocker, useLocation, useNavigate } from "react-router";

const closers: (() => void)[] = [];
const openings = new Set<() => void>();
const changes = new Set<() => void>();

export function closeTopLayer(): boolean {
  const close = closers.at(-1);
  close?.();
  return close !== undefined;
}

export function layerIsOpen(): boolean {
  return closers.length > 0;
}

export function openLayers(): number {
  return closers.length;
}

export function holdLayer(close: () => void): () => void {
  closers.push(close);
  for (const notify of [...openings, ...changes]) notify();
  return () => {
    const at = closers.lastIndexOf(close);
    if (at >= 0) closers.splice(at, 1);
    for (const notify of changes) notify();
  };
}

export function onLayerOpened(notify: () => void): () => void {
  openings.add(notify);
  return () => {
    openings.delete(notify);
  };
}

export function onLayersChanged(notify: () => void): () => void {
  changes.add(notify);
  return () => {
    changes.delete(notify);
  };
}

export function isFirstEntry(state: unknown): boolean {
  return typeof state === "object" && state !== null && "idx" in state && state.idx === 0;
}

const repeatedPage = "repeatedPage";

export function hasPageBehind(state: unknown): boolean {
  if (typeof state !== "object" || state === null || !("idx" in state) || state.idx === 0) return false;
  const kept = "usr" in state ? state.usr : null;
  return !(typeof kept === "object" && kept !== null && repeatedPage in kept);
}

export function useBackCloses(open: boolean, onClose: () => void): void {
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  });
  useEffect(() => (open ? holdLayer(() => latest.current()) : undefined), [open]);
}

export function PhoneBackGuard() {
  const blocker = useBlocker(({ historyAction }) => historyAction === NavigationType.Pop && layerIsOpen());
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    closeTopLayer();
    blocker.reset();
  }, [blocker]);
  const navigate = useNavigate();
  const here = useLocation();
  const latest = useRef(here);
  useEffect(() => {
    latest.current = here;
  });
  useEffect(
    () =>
      onLayerOpened(() => {
        if (!isFirstEntry(window.history.state)) return;
        const { state, ...place } = latest.current;
        void navigate(place, { state: { ...state, [repeatedPage]: true }, preventScrollReset: true });
      }),
    [navigate],
  );
  return null;
}
