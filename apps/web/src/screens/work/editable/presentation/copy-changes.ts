import type * as Y from "yjs";
import { Deck, type DeckSlide } from "@polen/shared";
import type { LiveRoomSnapshot } from "@polen/shared/live-room";
import {
  bringPieceCopy,
  comparePieceCopy,
  settingsPieceId,
  type PieceCopyComparison,
  type PieceSpec,
} from "../piece-copy-changes.ts";

export const deckSettingsId = settingsPieceId;

function slideTitle(slide: DeckSlide): string {
  const text = slide.title || slide.kicker || slide.subtitle || slide.items[0]?.heading || "";
  return text.replace(/[*_`]/g, "").trim();
}

const presentationPieces: PieceSpec<Deck, DeckSlide> = {
  pieces: (deck) => deck.slides,
  title: slideTitle,
  settings: (deck) => ({ theme: deck.theme, footer: deck.footer }),
  settingsTitle: (deck) => deck.footer,
  rebuild: (now, slides, settings) => {
    const next = Deck.safeParse({ ...now, ...settings, slides });
    return next.success ? next.data : null;
  },
};

export function roomDeckOf(room: LiveRoomSnapshot): Deck | null {
  if (room.kind !== "presentation") return null;
  const parsed = Deck.safeParse(room.content);
  return parsed.success ? parsed.data : null;
}

export function compareDeckCopy(base: Deck, copy: Deck, room: LiveRoomSnapshot): PieceCopyComparison {
  const now = roomDeckOf(room);
  return now ? comparePieceCopy(presentationPieces, base, copy, now) : { mine: [], later: [] };
}

export function bringDeckCopy(doc: Y.Doc, base: Deck, copy: Deck, origin: unknown = null): boolean {
  return bringPieceCopy(doc, presentationPieces, roomDeckOf, base, copy, origin);
}
