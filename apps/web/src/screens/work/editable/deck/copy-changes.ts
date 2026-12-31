import type * as Y from "yjs";
import { HtmlDeck, type HtmlDeckSlide } from "@polen/shared";
import type { LiveRoomSnapshot } from "@polen/shared/live-room";
import { bringPieceCopy, comparePieceCopy, type PieceCopyComparison, type PieceSpec } from "../piece-copy-changes.ts";

const titleLength = 80;

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " };

function plainText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name: string) => entities[name] ?? " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function htmlSlideTitle(html: string): string {
  const heading = /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(html)?.[1];
  const text = heading === undefined ? plainText(html) : plainText(heading);
  return text.slice(0, titleLength);
}

const htmlDeckPieces: PieceSpec<HtmlDeck, HtmlDeckSlide> = {
  pieces: (deck) => deck.slides,
  title: (slide) => htmlSlideTitle(slide.html),
  settings: (deck) => ({ css: deck.css }),
  rebuild: (now, slides, settings) => {
    const next = HtmlDeck.safeParse({ ...now, ...settings, slides });
    return next.success ? next.data : null;
  },
};

export function roomHtmlDeckOf(room: LiveRoomSnapshot): HtmlDeck | null {
  if (room.kind !== "deck") return null;
  const parsed = HtmlDeck.safeParse(room.content);
  return parsed.success ? parsed.data : null;
}

export function compareHtmlDeckCopy(base: HtmlDeck, copy: HtmlDeck, room: LiveRoomSnapshot): PieceCopyComparison {
  const now = roomHtmlDeckOf(room);
  return now ? comparePieceCopy(htmlDeckPieces, base, copy, now) : { mine: [], later: [] };
}

export function bringHtmlDeckCopy(doc: Y.Doc, base: HtmlDeck, copy: HtmlDeck, origin: unknown = null): boolean {
  return bringPieceCopy(doc, htmlDeckPieces, roomHtmlDeckOf, base, copy, origin);
}
