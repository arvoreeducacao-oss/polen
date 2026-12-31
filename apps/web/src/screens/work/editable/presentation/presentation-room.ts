import type * as Y from "yjs";
import { Deck } from "@polen/shared";
import { writeLiveRoomChange, type LiveRoomSnapshot } from "@polen/shared/live-room";
import type { DeckHistory } from "../../../slides/editor/history.ts";
import type { DocumentRoomBinding } from "../document/document-room.ts";
import { ownUndo, useLiveRoomContent } from "../live-room-content.ts";
import type { DeckPerson } from "./deck-presence.ts";

export { ownUndo };

export function roomDeck(snapshot: LiveRoomSnapshot | null): Deck | null {
  if (snapshot?.kind !== "presentation") return null;
  const parsed = Deck.safeParse(snapshot.content);
  return parsed.success ? parsed.data : null;
}

export type PresentationRoom = {
  deck: Deck | null;
  writable: boolean;
  change: (next: Deck) => void;
  history: DeckHistory<Deck>;
  people: DeckPerson[];
  publish: (slideId: string | null, selected: readonly string[]) => void;
};

export function writeDeck(doc: Y.Doc, base: LiveRoomSnapshot, next: Deck, origin: object): LiveRoomSnapshot | null {
  return writeLiveRoomChange(doc, base, next, origin);
}

export function usePresentationRoom(room: DocumentRoomBinding | null): PresentationRoom {
  const { content, ...live } = useLiveRoomContent(room, roomDeck);
  return { ...live, deck: content };
}
