import { useLayoutEffect, useRef } from "react";
import { onLayersChanged, openLayers } from "./back-guard.tsx";

export type AppBarAction = { id: string; label: string; icon: string };
export type AppBarItem = AppBarAction & { iconOn?: string };
export type AppBar = { items: AppBarItem[]; active: string; action: AppBarAction };

declare global {
  interface Window {
    toolsAppBar?: { version: number; show: (bar: AppBar) => void; hide: () => void };
  }
}

export const appBarEvent = "toolsappbar";

const firstSystemBar = 2;

type Raised = { bar: AppBar; choose: (id: string) => void };

const raised: Raised[] = [];
let drawn: string | null = null;
let covers = 0;
let settling = false;
let stopWatching: (() => void) | null = null;

export function appDrawsBar(): boolean {
  return typeof window !== "undefined" && (window.toolsAppBar?.version ?? 0) >= firstSystemBar;
}

function settle(): void {
  settling = false;
  const app = window.toolsAppBar;
  if (!app) return;
  const last = raised.at(-1);
  const bar = last && covers === 0 && openLayers() === 0 ? last.bar : null;
  const next = bar && JSON.stringify(bar);
  if (next === drawn) return;
  drawn = next;
  if (bar) app.show(bar);
  else app.hide();
}

function settleSoon(): void {
  if (settling || !appDrawsBar()) return;
  settling = true;
  queueMicrotask(settle);
}

export function coverAppBar(): () => void {
  covers += 1;
  settleSoon();
  return () => {
    covers -= 1;
    settleSoon();
  };
}

function onChosen(event: Event): void {
  const id: unknown = event instanceof CustomEvent ? event.detail : null;
  const last = raised.at(-1);
  if (!last || drawn === null || typeof id !== "string") return;
  if (last.bar.items.some((item) => item.id === id)) drawn = JSON.stringify({ ...last.bar, active: id });
  last.choose(id);
}

function watch(): () => void {
  const forget = onLayersChanged(settleSoon);
  window.addEventListener(appBarEvent, onChosen);
  return () => {
    forget();
    window.removeEventListener(appBarEvent, onChosen);
  };
}

export function raiseAppBar(raising: Raised): () => void {
  raised.push(raising);
  stopWatching ??= watch();
  settleSoon();
  return () => {
    const at = raised.lastIndexOf(raising);
    if (at >= 0) raised.splice(at, 1);
    if (raised.length === 0) {
      stopWatching?.();
      stopWatching = null;
    }
    settleSoon();
  };
}

export function useAppBar({ bar, choose }: Raised): void {
  const latest = useRef(choose);
  useLayoutEffect(() => {
    latest.current = choose;
  });
  const wanted = JSON.stringify(bar);
  useLayoutEffect(
    () => raiseAppBar({ bar: JSON.parse(wanted) as AppBar, choose: (id) => latest.current(id) }),
    [wanted],
  );
}
