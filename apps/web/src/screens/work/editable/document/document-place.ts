import type { EditorView } from "@tiptap/pm/view";
import { currentFoundClass } from "./find-extension.ts";

const roomAround = 24;
const toggledGroup = ".bn-toggle-slot > .bn-block-group";
const closedButton = ':scope > .bn-toggle-button[aria-expanded="false"]';

function scrollerOf(element: Element): Element {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if ((overflowY === "auto" || overflowY === "scroll") && parent.scrollHeight > parent.clientHeight) return parent;
  }
  return document.documentElement;
}

export function sightOf(element: Element): { top: number; bottom: number } {
  const box = scrollerOf(element).getBoundingClientRect();
  const screen = window.visualViewport;
  const screenTop = screen?.offsetTop ?? 0;
  const screenBottom = screenTop + (screen?.height ?? window.innerHeight);
  return { top: Math.max(box.top, screenTop), bottom: Math.min(box.bottom, screenBottom) };
}

export function searchStart(view: EditorView, host: Element | null): number {
  if (!host) return 0;
  const { top, bottom } = sightOf(host);
  const { from } = view.state.selection;
  const caret = view.coordsAtPos(from);
  if (caret.top >= top && caret.bottom <= bottom) return from;
  const text = view.dom.getBoundingClientRect();
  return view.posAtCoords({ left: text.left + text.width / 2, top: Math.max(top, text.top) + 1 })?.pos ?? 0;
}

function openToggles(found: Element): void {
  for (let group = found.closest(toggledGroup); group; group = group.parentElement?.closest(toggledGroup) ?? null)
    group.parentElement?.parentElement?.querySelector<HTMLElement>(closedButton)?.click();
}

export function revealFound(host: Element | null): void {
  const found = host?.querySelector(`.${currentFoundClass}`);
  if (!host || !found) return;
  openToggles(found);
  const sight = sightOf(host);
  const box = found.getBoundingClientRect();
  const bar = host.querySelector(".document-find-box")?.getBoundingClientRect().bottom ?? sight.top;
  const visible = box.top >= Math.max(sight.top, bar) + roomAround && box.bottom <= sight.bottom - roomAround;
  found.scrollIntoView({ block: visible ? "nearest" : "center", inline: "nearest" });
}

export function keepInBox(box: Element, row: Element): void {
  const frame = box.getBoundingClientRect();
  const { top, bottom } = row.getBoundingClientRect();
  if (top < frame.top) box.scrollTop -= frame.top - top;
  else if (bottom > frame.bottom) box.scrollTop += bottom - frame.bottom;
}

const gentle = "(prefers-reduced-motion: no-preference)";

export function goToBlock(host: Element, blockId: string): void {
  const block = host.querySelector(`.bn-block-outer[data-id="${CSS.escape(blockId)}"]`);
  if (!block) return;
  openToggles(block);
  block.scrollIntoView({ block: "start", behavior: window.matchMedia(gentle).matches ? "smooth" : "auto" });
}
