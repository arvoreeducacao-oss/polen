import { htmlDeckSlideSteps, type HtmlDeck, type HtmlDeckFrameTransition } from "@polen/shared";

export type DeckPosition = { index: number; step: number };

export type DeckMove = DeckPosition & { play: boolean; transition: HtmlDeckFrameTransition | null };

export function slideSteps(deck: HtmlDeck, index: number): number {
  const slide = deck.slides[index];
  return slide ? htmlDeckSlideSteps(slide.html) : 0;
}

function slideTransition(
  deck: HtmlDeck,
  from: number,
  to: number,
  reducedMotion: boolean,
): HtmlDeckFrameTransition | null {
  if (reducedMotion || from === to) return null;
  const direction = to > from ? "forward" : "backward";
  const name = deck.slides[direction === "forward" ? to : from]?.transition ?? "none";
  return name === "none" ? null : { name, direction };
}

export function startPosition(deck: HtmlDeck, slideId: string | null): DeckMove {
  const found = deck.slides.findIndex((slide) => slide.id === slideId);
  return { index: Math.max(0, found), step: 0, play: true, transition: null };
}

export function nextPosition(deck: HtmlDeck, at: DeckPosition, reducedMotion: boolean): DeckMove | null {
  if (at.step < slideSteps(deck, at.index)) return { index: at.index, step: at.step + 1, play: true, transition: null };
  if (at.index >= deck.slides.length - 1) return null;
  const index = at.index + 1;
  return { index, step: 0, play: true, transition: slideTransition(deck, at.index, index, reducedMotion) };
}

export function previousPosition(deck: HtmlDeck, at: DeckPosition, reducedMotion: boolean): DeckMove | null {
  if (at.step > 0) return { index: at.index, step: at.step - 1, play: false, transition: null };
  if (at.index <= 0) return null;
  const index = at.index - 1;
  return {
    index,
    step: slideSteps(deck, index),
    play: true,
    transition: slideTransition(deck, at.index, index, reducedMotion),
  };
}

export function jumpPosition(deck: HtmlDeck, at: DeckPosition, index: number, reducedMotion: boolean): DeckMove {
  const target = Math.max(0, Math.min(deck.slides.length - 1, index));
  return { index: target, step: 0, play: true, transition: slideTransition(deck, at.index, target, reducedMotion) };
}
