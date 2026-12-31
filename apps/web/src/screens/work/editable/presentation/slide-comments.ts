import { createContext, useContext } from "react";
import {
  DriveSlideAnchor,
  deckPieceText,
  deckSlidePieces,
  deckSlideTitle,
  htmlDeckBlockedElements,
  htmlDeckSlideTitle,
  maxDriveSlideLabelChars,
  type Deck,
  type DeckElementKind,
  type DeckPieceId,
  type HtmlDeck,
  type HtmlDeckSlide,
} from "@polen/shared";
import { htmlPieceKey, type LiveSlide, type SlidePieceKind } from "../../../drive/comment-threads.ts";

export type SlideMark = { commentId: string; anchor: DriveSlideAnchor; initials: string | null };

export type SlideComments = {
  marks: readonly SlideMark[];
  counts: ReadonlyMap<string, number>;
  focused: string | null;
  pending: DriveSlideAnchor | null;
  focusRequest: number;
  canComment: boolean;
  onTarget: (anchor: DriveSlideAnchor | null) => void;
  onSlides: (live: ReadonlyMap<string, LiveSlide>) => void;
};

export const SlideCommentsContext = createContext<SlideComments | null>(null);

export function useSlideComments(): SlideComments | null {
  return useContext(SlideCommentsContext);
}

const elementKinds: Record<DeckElementKind, SlidePieceKind> = {
  text: "text",
  shape: "shape",
  image: "image",
  table: "table",
  chart: "chart",
};

const layoutKinds: Record<DeckPieceId, SlidePieceKind> = {
  heading: "title",
  cover: "title",
  body: "text",
  quote: "quote",
  image: "image",
  table: "table",
  chart: "chart",
  rule: "line",
  "items.1": "item",
  "items.2": "item",
  "items.3": "item",
  "items.4": "item",
  "items.5": "item",
  "items.6": "item",
};

export function liveSlidesOf(deck: Deck): Map<string, LiveSlide> {
  return new Map(
    deck.slides.map((slide, index) => [
      slide.id,
      {
        index,
        pieces: new Map<string, SlidePieceKind>([
          ...deckSlidePieces(slide).map((piece): [string, SlidePieceKind] => [piece, layoutKinds[piece]]),
          ...slide.elements.map((element): [string, SlidePieceKind] => [element.id, elementKinds[element.kind]]),
        ]),
      },
    ]),
  );
}

export function liveSlidesSignature(live: ReadonlyMap<string, LiveSlide>): string {
  return [...live].map(([id, slide]) => `${id}:${slide.index}:${[...slide.pieces.keys()].join(",")}`).join("|");
}

export function slideAnchorOf(deck: Deck, slideId: string, piece: string | null): DriveSlideAnchor | null {
  const slide = deck.slides.find((candidate) => candidate.id === slideId);
  if (!slide) return null;
  const title = deckSlideTitle(slide).slice(0, maxDriveSlideLabelChars);
  if (piece === null) return { slide: slide.id, title };
  const text = deckPieceText(slide, piece);
  if (text === null) return { slide: slide.id, title };
  const anchor = DriveSlideAnchor.safeParse({
    slide: slide.id,
    title,
    piece: { id: piece, label: text.slice(0, maxDriveSlideLabelChars) },
  });
  return anchor.success ? anchor.data : { slide: slide.id, title };
}

function htmlSelectorOf(node: Element): string {
  const classes = Array.from(node.classList)
    .slice(0, 2)
    .map((name) => `.${name}`);
  return (node.tagName.toLowerCase() + classes.join("")).slice(0, 80);
}

function htmlSlidePieces(html: string): Map<string, SlidePieceKind> {
  const pieces = new Map<string, SlidePieceKind>();
  if (typeof DOMParser === "undefined") return pieces;
  const page = new DOMParser().parseFromString(
    `<!doctype html><html><body><section>${html}</section></body></html>`,
    "text/html",
  );
  const section = page.body.firstElementChild;
  if (!section) return pieces;
  for (const node of section.querySelectorAll(htmlDeckBlockedElements)) node.remove();
  const visit = (parent: Element, prefix: string) => {
    Array.from(parent.children).forEach((child, index) => {
      const path = prefix ? `${prefix}.${index}` : String(index);
      pieces.set(htmlPieceKey({ path, selector: htmlSelectorOf(child) }), "element");
      visit(child, path);
    });
  };
  visit(section, "");
  return pieces;
}

export function liveHtmlSlidesOf(deck: HtmlDeck): Map<string, LiveSlide> {
  return new Map(deck.slides.map((slide, index) => [slide.id, { index, pieces: htmlSlidePieces(slide.html) }]));
}

export type PickedHtmlPiece = { path: string; selector: string; label: string };

export function htmlSlideAnchorOf(slide: HtmlDeckSlide, picked: PickedHtmlPiece | null): DriveSlideAnchor {
  const title = htmlDeckSlideTitle(slide);
  if (!picked) return { slide: slide.id, title };
  const label = picked.label.replace(/\s+/g, " ").trim().slice(0, maxDriveSlideLabelChars);
  const anchor = DriveSlideAnchor.safeParse({
    slide: slide.id,
    title,
    piece: { element: { path: picked.path, selector: picked.selector, label, html: "" }, label },
  });
  return anchor.success ? anchor.data : { slide: slide.id, title };
}
