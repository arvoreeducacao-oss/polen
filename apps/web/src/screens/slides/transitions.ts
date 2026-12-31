import type { Deck, DeckTransition } from "@polen/shared";

export type SlideChange = {
  from: number;
  transition: Exclude<DeckTransition, "none">;
  direction: "forward" | "backward";
};

export const transitionMilliseconds = 500;

export function slideChange(deck: Deck, from: number, to: number, reducedMotion: boolean): SlideChange | null {
  if (reducedMotion || from === to) return null;
  const direction = to > from ? "forward" : "backward";
  const transition = deck.slides[direction === "forward" ? to : from]?.transition ?? "none";
  return transition === "none" ? null : { from, transition, direction };
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

const pptxTransitionXml: Record<Exclude<DeckTransition, "none">, string> = {
  fade: '<p:transition spd="fast"><p:fade/></p:transition>',
  push: '<p:transition spd="fast"><p:push dir="l"/></p:transition>',
  wipe: '<p:transition spd="fast"><p:wipe dir="r"/></p:transition>',
};

export function withSlideTransition(slideXml: string, transition: DeckTransition): string {
  if (transition === "none" || slideXml.includes("<p:transition")) return slideXml;
  const xml = pptxTransitionXml[transition];
  const timing = slideXml.indexOf("<p:timing");
  if (timing >= 0) return slideXml.slice(0, timing) + xml + slideXml.slice(timing);
  const end = slideXml.lastIndexOf("</p:sld>");
  return end >= 0 ? slideXml.slice(0, end) + xml + slideXml.slice(end) : slideXml;
}
