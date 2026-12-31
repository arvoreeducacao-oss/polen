import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { presentationSpec, type Deck } from "@polen/shared";
import { liveRoomSnapshot, liveRoomState } from "@polen/shared/live-room";
import { ownUndo, roomDeck, writeDeck } from "./presentation-room.ts";

function twoSlides(): Deck {
  const blank = presentationSpec.empty();
  const first = blank.slides[0];
  if (!first) throw new Error("a blank deck has a slide");
  return {
    ...blank,
    slides: [
      { ...first, id: "s_intro", title: "Northwind kickoff" },
      { ...first, id: "s_plan", title: "Plan" },
    ],
  };
}

function roomOf(deck: Deck): Y.Doc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, liveRoomState("presentation", deck));
  return doc;
}

function titles(doc: Y.Doc): string[] {
  return roomDeck(liveRoomSnapshot(doc))?.slides.map((slide) => slide.title ?? "") ?? [];
}

function retitle(doc: Y.Doc, origin: object | null, slideId: string, title: string): void {
  const base = liveRoomSnapshot(doc);
  const deck = roomDeck(base);
  if (!base || !deck) throw new Error("no presentation room");
  const next = { ...deck, slides: deck.slides.map((slide) => (slide.id === slideId ? { ...slide, title } : slide)) };
  writeDeck(doc, base, next, origin ?? {});
}

describe("presentation room", () => {
  it("reads the deck of a presentation room and nothing else", () => {
    const doc = roomOf(twoSlides());
    expect(titles(doc)).toEqual(["Northwind kickoff", "Plan"]);
    const board = new Y.Doc();
    expect(roomDeck(liveRoomSnapshot(board))).toBeNull();
  });

  it("undoes only what this person did, after someone else changed another slide", () => {
    const doc = roomOf(twoSlides());
    const mine = {};
    const undo = ownUndo(doc, mine);
    retitle(doc, mine, "s_intro", "Northwind kickoff, final");
    retitle(doc, null, "s_plan", "Plan for March");
    expect(titles(doc)).toEqual(["Northwind kickoff, final", "Plan for March"]);
    undo.undo();
    expect(titles(doc)).toEqual(["Northwind kickoff", "Plan for March"]);
    undo.redo();
    expect(titles(doc)).toEqual(["Northwind kickoff, final", "Plan for March"]);
    undo.destroy();
  });

  it("has nothing to undo when only others changed the room", () => {
    const doc = roomOf(twoSlides());
    const undo = ownUndo(doc, {});
    retitle(doc, null, "s_plan", "Plan for March");
    expect(undo.undoStack).toHaveLength(0);
    undo.destroy();
  });
});
