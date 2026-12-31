import { useState, type UIEvent } from "react";

const titleGoneAt = 56;

export function useTitleGone(place: string) {
  const [goneIn, setGoneIn] = useState<string | null>(null);
  const follow = (event: UIEvent<HTMLElement>) => {
    const scroller = event.target;
    if (!(scroller instanceof HTMLElement) || !scroller.matches(".editable-editor")) return;
    const next = scroller.scrollTop > titleGoneAt ? place : null;
    if (next !== goneIn) setGoneIn(next);
  };
  return { gone: goneIn === place, follow };
}
