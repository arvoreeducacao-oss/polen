import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { blankDesign, blankHtmlDeck, type Design, type HtmlDeck } from "@polen/shared";
import { liveRoomSnapshot, liveRoomState, writeLiveRoomChange, type LiveRoomKind } from "@polen/shared/live-room";
import { roomHtmlDeck } from "./deck/editor.tsx";
import { roomDesign } from "./design/editor.tsx";
import { ownUndo } from "./live-room-content.ts";

function roomOf(kind: LiveRoomKind, content: object): Y.Doc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, liveRoomState(kind, content));
  return doc;
}

function changeDeck(doc: Y.Doc, origin: object, change: (deck: HtmlDeck) => HtmlDeck): void {
  const base = liveRoomSnapshot(doc);
  const deck = roomHtmlDeck(base);
  if (!base || !deck) throw new Error("no deck room");
  writeLiveRoomChange(doc, base, change(deck), origin);
}

function slideHtml(doc: Y.Doc): string {
  return roomHtmlDeck(liveRoomSnapshot(doc))?.slides[0]?.html ?? "";
}

const twoParts = {
  ...blankHtmlDeck("s_kickoff"),
  slides: [{ id: "s_kickoff", html: "<h1>Northwind</h1><p>Plan</p>", notes: "", transition: "none" as const }],
};

describe("deck and design rooms", () => {
  it("reads only the room of its own kind", () => {
    const deckDoc = roomOf("deck", twoParts);
    expect(roomHtmlDeck(liveRoomSnapshot(deckDoc))?.slides.map((slide) => slide.id)).toEqual(["s_kickoff"]);
    expect(roomDesign(liveRoomSnapshot(deckDoc))).toBeNull();
    const designDoc = roomOf("design", blankDesign("f_home"));
    expect(roomDesign(liveRoomSnapshot(designDoc))?.frames.map((frame) => frame.id)).toEqual(["f_home"]);
    expect(roomHtmlDeck(liveRoomSnapshot(designDoc))).toBeNull();
  });

  it("keeps two people's changes to different parts of the same slide, and undo takes back only one's own", () => {
    const doc = roomOf("deck", twoParts);
    const mine = {};
    const theirs = {};
    const undo = ownUndo(doc, mine);
    const setHtml = (html: string) => (deck: HtmlDeck) => ({
      ...deck,
      slides: deck.slides.map((slide) => ({ ...slide, html })),
    });
    changeDeck(doc, mine, setHtml("<h1>Northwind 2027</h1><p>Plan</p>"));
    changeDeck(doc, theirs, setHtml("<h1>Northwind 2027</h1><p>Plan for Q3</p>"));
    expect(slideHtml(doc)).toBe("<h1>Northwind 2027</h1><p>Plan for Q3</p>");
    undo.undo();
    expect(slideHtml(doc)).toBe("<h1>Northwind</h1><p>Plan for Q3</p>");
    undo.redo();
    expect(slideHtml(doc)).toBe("<h1>Northwind 2027</h1><p>Plan for Q3</p>");
    undo.destroy();
  });

  it("keeps someone else's change to the same slide when a person saves text typed on the version they were looking at", () => {
    const doc = roomOf("deck", twoParts);
    const held = liveRoomSnapshot(doc);
    const heldDeck = roomHtmlDeck(held);
    if (!held || !heldDeck) throw new Error("no deck room");
    changeDeck(doc, {}, (deck) => ({
      ...deck,
      slides: deck.slides.map((slide) => ({ ...slide, html: "<h1>Northwind</h1><p>Plan for Q3</p>" })),
    }));
    const typed = {
      ...heldDeck,
      slides: heldDeck.slides.map((slide) => ({ ...slide, html: "<h1>Northwind 2027</h1><p>Plan</p>" })),
    };
    writeLiveRoomChange(doc, held, typed, {});
    expect(slideHtml(doc)).toBe("<h1>Northwind 2027</h1><p>Plan for Q3</p>");
  });

  it("undoes a screen this person moved without moving back a screen someone else added", () => {
    const doc = roomOf("design", blankDesign("f_home"));
    const mine = {};
    const undo = ownUndo(doc, mine);
    const write = (origin: object, change: (design: Design) => Design) => {
      const base = liveRoomSnapshot(doc);
      const design = roomDesign(base);
      if (!base || !design) throw new Error("no design room");
      writeLiveRoomChange(doc, base, change(design), origin);
    };
    write(mine, (design) => ({ ...design, frames: design.frames.map((frame) => ({ ...frame, x: 400 })) }));
    write({}, (design) => ({
      ...design,
      frames: [...design.frames, { ...design.frames[0]!, id: "f_cart", name: "Cart", x: 900 }],
    }));
    undo.undo();
    const frames = roomDesign(liveRoomSnapshot(doc))?.frames.map((frame) => [frame.id, frame.x]);
    expect(frames).toEqual([
      ["f_home", 0],
      ["f_cart", 900],
    ]);
    undo.destroy();
  });
});
