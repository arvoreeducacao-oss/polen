import type { EditableKindSpec } from "../editable.ts";
import { HtmlDeck, blankHtmlDeck, htmlDeckFileIds, htmlDeckSearchText, renameHtmlDeckFiles } from "../deck/deck.ts";

const slideIdAlphabet = "0123456789abcdefghijkmnpqrstuvwxyz";

export function newHtmlDeckSlideId(): string {
  const bytes = new Uint8Array(10);
  globalThis.crypto.getRandomValues(bytes);
  let body = "";
  for (const byte of bytes) body += slideIdAlphabet[byte % slideIdAlphabet.length];
  return `s_${body}`;
}

export const deckSpec: EditableKindSpec<HtmlDeck> = {
  kind: "deck",
  content: HtmlDeck,
  empty: () => blankHtmlDeck(newHtmlDeckSlideId()),
  searchText: htmlDeckSearchText,
  changes: {
    unit: "slide",
    entries: (deck) => deck.slides.map((slide) => [slide.id, JSON.stringify([slide.html, slide.notes])] as const),
  },
  files: {
    ids: (deck) => htmlDeckFileIds(deck),
    rename: (deck, renamed) => ({
      ...deck,
      css: renameHtmlDeckFiles(deck.css, renamed),
      slides: deck.slides.map((slide) => ({ ...slide, html: renameHtmlDeckFiles(slide.html, renamed) })),
    }),
  },
};
