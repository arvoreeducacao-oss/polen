import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { applyDeckOps, blankDeck, type Deck, type DeckOp } from "@polen/shared";
import { liveRoomSnapshot, liveRoomState } from "@polen/shared/live-room";
import { bringDeckCopy, compareDeckCopy, deckSettingsId, roomDeckOf } from "./copy-changes.ts";

const base: Deck = applyDeckOps(blankDeck("s_cover"), [
  { op: "set_text", index: 1, path: "title", text: "Northwind kickoff" },
  { op: "insert_slide", slide: { layout: "bullets", title: "Plan" } },
  { op: "insert_slide", slide: { layout: "closing", title: "Thanks" } },
]);
const [cover, plan, closing] = base.slides.map((slide) => slide.id);

function changed(deck: Deck, ops: DeckOp[]): Deck {
  return applyDeckOps(deck, ops, { newSlideId: () => "s_fresh1", newElementId: () => "e_fresh1" });
}

function roomOf(deck: Deck): Y.Doc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, liveRoomState("presentation", deck));
  return doc;
}

function snapshot(doc: Y.Doc) {
  const room = liveRoomSnapshot(doc);
  if (!room) throw new Error("no room");
  return room;
}

function titles(doc: Y.Doc): string[] {
  return roomDeckOf(snapshot(doc))?.slides.map((slide) => slide.title) ?? [];
}

describe("compareDeckCopy", () => {
  it("finds nothing when the copy is the room, even after a round trip through the room", () => {
    const doc = roomOf(base);
    expect(compareDeckCopy(base, base, snapshot(doc))).toEqual({ mine: [], later: [] });
  });

  it("splits the slides this copy changed from the ones others changed later", () => {
    const copy = changed(base, [{ op: "set_text", index: 2, path: "title", text: "Plan for Q3" }]);
    const doc = roomOf(changed(base, [{ op: "set_text", index: 3, path: "title", text: "Thank you" }]));
    const { mine, later } = compareDeckCopy(base, copy, snapshot(doc));
    expect(mine).toEqual([
      { id: plan, inBase: true, copy: { number: 2, title: "Plan for Q3" }, now: { number: 2, title: "Plan" } },
    ]);
    expect(later.map((change) => change.id)).toEqual([closing]);
  });

  it("lists a new slide, a removed slide and a new theme of the copy", () => {
    const copy = changed(base, [
      { op: "insert_slide", index: 2, slide: { layout: "section", title: "Why now" } },
      { op: "delete_slide", index: 4 },
      { op: "set_deck", theme: "ocean" },
    ]);
    const { mine } = compareDeckCopy(base, copy, snapshot(roomOf(base)));
    expect(mine.map((change) => [change.id, change.copy?.number ?? null, change.now?.number ?? null])).toEqual([
      ["s_fresh1", 2, null],
      [deckSettingsId, 0, 0],
      [closing, null, 3],
    ]);
  });
});

describe("bringDeckCopy", () => {
  it("brings only this copy's slides and keeps what others changed later", () => {
    const copy = changed(base, [{ op: "set_text", index: 2, path: "title", text: "Plan for Q3" }]);
    const doc = roomOf(changed(base, [{ op: "set_text", index: 3, path: "title", text: "Thank you" }]));
    expect(bringDeckCopy(doc, base, copy)).toBe(true);
    expect(titles(doc)).toEqual(["Northwind kickoff", "Plan for Q3", "Thank you"]);
    expect(compareDeckCopy(base, copy, snapshot(doc)).mine).toEqual([]);
  });

  it("puts a new slide after the slide it followed in the copy, removes a deleted one and takes the theme", () => {
    const copy = changed(base, [
      { op: "insert_slide", index: 2, slide: { layout: "section", title: "Why now" } },
      { op: "delete_slide", index: 4 },
      { op: "set_deck", theme: "ocean" },
    ]);
    const doc = roomOf(changed(base, [{ op: "move_slide", index: 1, to: 2 }]));
    expect(bringDeckCopy(doc, base, copy)).toBe(true);
    const deck = roomDeckOf(snapshot(doc));
    expect(deck?.slides.map((slide) => slide.id)).toEqual([plan, cover, "s_fresh1"]);
    expect(deck?.theme).toBe("ocean");
  });

  it("does not bring back a slide someone deleted after the copy was made", () => {
    const copy = changed(base, [{ op: "set_text", index: 3, path: "title", text: "Thank you all" }]);
    const doc = roomOf(changed(base, [{ op: "delete_slide", index: 3 }]));
    expect(bringDeckCopy(doc, base, copy)).toBe(true);
    expect(titles(doc)).toEqual(["Northwind kickoff", "Plan"]);
  });

  it("keeps a later change someone made to another field of the same slide", () => {
    const copy = changed(base, [{ op: "set_text", index: 2, path: "title", text: "Plan for Q3" }]);
    const doc = roomOf(changed(base, [{ op: "set_text", index: 2, path: "notes", text: "Open with the numbers" }]));
    expect(bringDeckCopy(doc, base, copy)).toBe(true);
    const slide = roomDeckOf(snapshot(doc))?.slides[1];
    expect(slide?.title).toBe("Plan for Q3");
    expect(slide?.notes).toBe("Open with the numbers");
  });
});
