import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { HtmlDeck } from "@polen/shared";
import { liveRoomSnapshot, liveRoomState } from "@polen/shared/live-room";
import { settingsPieceId } from "../piece-copy-changes.ts";
import { bringHtmlDeckCopy, compareHtmlDeckCopy, htmlSlideTitle, roomHtmlDeckOf } from "./copy-changes.ts";

const slide = (id: string, html: string) => ({ id, html, notes: "", transition: "none" as const });

const base: HtmlDeck = {
  schemaVersion: 1,
  css: ".moss-slide{background:#fbfaf7}",
  slides: [
    slide("s_cover", "<h1>Northwind kickoff</h1>"),
    slide("s_plan", "<h2>Plan</h2><p>Three plays</p>"),
    slide("s_close", "<h1>Thanks</h1>"),
  ],
};

function roomOf(deck: HtmlDeck): Y.Doc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, liveRoomState("deck", deck));
  return doc;
}

function snapshot(doc: Y.Doc) {
  const room = liveRoomSnapshot(doc);
  if (!room) throw new Error("no room");
  return room;
}

function withHtml(deck: HtmlDeck, id: string, html: string): HtmlDeck {
  return { ...deck, slides: deck.slides.map((item) => (item.id === id ? { ...item, html } : item)) };
}

describe("htmlSlideTitle", () => {
  it("takes the first heading as plain text, or the slide's text when it has none", () => {
    expect(htmlSlideTitle('<h2 class="t">Q3 <em>plan</em> &amp; goals</h2><p>Body</p>')).toBe("Q3 plan & goals");
    expect(htmlSlideTitle("<style>h1{}</style><p>Only a line</p>")).toBe("Only a line");
  });
});

describe("HTML deck copies", () => {
  it("finds nothing after a round trip through the room", () => {
    expect(compareHtmlDeckCopy(base, base, snapshot(roomOf(base)))).toEqual({ mine: [], later: [] });
  });

  it("splits the slides this copy changed from the ones others changed later, with the theme", () => {
    const copy = {
      ...withHtml(base, "s_plan", "<h2>Plan for Q3</h2><p>Three plays</p>"),
      css: ".moss-slide{background:#0e1a14}",
    };
    const doc = roomOf(withHtml(base, "s_close", "<h1>Thank you</h1>"));
    const { mine, later } = compareHtmlDeckCopy(base, copy, snapshot(doc));
    expect(mine.map((change) => [change.id, change.copy?.title, change.now?.title])).toEqual([
      ["s_plan", "Plan for Q3", "Plan"],
      [settingsPieceId, "", ""],
    ]);
    expect(later.map((change) => change.id)).toEqual(["s_close"]);
  });

  it("brings only this copy's slides and theme, and keeps what others changed later", () => {
    const copy = {
      ...withHtml(base, "s_plan", "<h2>Plan for Q3</h2><p>Three plays</p>"),
      css: ".moss-slide{background:#0e1a14}",
    };
    const doc = roomOf(withHtml(base, "s_close", "<h1>Thank you</h1>"));
    expect(bringHtmlDeckCopy(doc, base, copy)).toBe(true);
    const deck = roomHtmlDeckOf(snapshot(doc));
    expect(deck?.slides.map((item) => item.html)).toEqual([
      "<h1>Northwind kickoff</h1>",
      "<h2>Plan for Q3</h2><p>Three plays</p>",
      "<h1>Thank you</h1>",
    ]);
    expect(deck?.css).toBe(".moss-slide{background:#0e1a14}");
  });

  it("keeps a later change someone made elsewhere in the same slide", () => {
    const copy = withHtml(base, "s_plan", "<h2>Plan for Q3</h2><p>Three plays</p>");
    const doc = roomOf(withHtml(base, "s_plan", "<h2>Plan</h2><p>Four plays</p>"));
    expect(bringHtmlDeckCopy(doc, base, copy)).toBe(true);
    expect(roomHtmlDeckOf(snapshot(doc))?.slides[1]?.html).toBe("<h2>Plan for Q3</h2><p>Four plays</p>");
  });

  it("changes nothing when the room already has the copy's change", () => {
    const copy = withHtml(base, "s_plan", "<h2>Plan for Q3</h2><p>Three plays</p>");
    const doc = roomOf(copy);
    expect(bringHtmlDeckCopy(doc, base, copy)).toBe(true);
    expect(roomHtmlDeckOf(snapshot(doc))?.slides[1]?.html).toBe("<h2>Plan for Q3</h2><p>Three plays</p>");
  });

  it("brings a copy again without doubling what already reached the slide", () => {
    const copy = withHtml(base, "s_plan", "<h2>Plan for Q3</h2><p>Three plays this year</p>");
    const doc = roomOf(withHtml(base, "s_plan", "<h2>Plan for Q3</h2><p>Three plays</p>"));
    expect(bringHtmlDeckCopy(doc, base, copy)).toBe(true);
    expect(roomHtmlDeckOf(snapshot(doc))?.slides[1]?.html).toBe("<h2>Plan for Q3</h2><p>Three plays this year</p>");
  });

  it("keeps a change someone made between two changes of the copy in the same slide", () => {
    const start = withHtml(base, "s_plan", "<h2>Plan</h2><p>Three plays</p><p>Owner: Grace</p>");
    const copy = withHtml(start, "s_plan", "<h2>Plan for Q3</h2><p>Three plays</p><p>Owner: Grace Hopper</p>");
    const doc = roomOf(withHtml(start, "s_plan", "<h2>Plan</h2><p>Four plays</p><p>Owner: Grace</p>"));
    expect(bringHtmlDeckCopy(doc, start, copy)).toBe(true);
    expect(roomHtmlDeckOf(snapshot(doc))?.slides[1]?.html).toBe(
      "<h2>Plan for Q3</h2><p>Four plays</p><p>Owner: Grace Hopper</p>",
    );
  });

  it("adds only the words that did not reach the slide yet", () => {
    const copy = withHtml(base, "s_plan", "<h2>Plan</h2><p>Three plays this year</p>");
    const doc = roomOf(withHtml(base, "s_plan", "<h2>Plan</h2><p>Three plays this</p>"));
    expect(bringHtmlDeckCopy(doc, base, copy)).toBe(true);
    expect(roomHtmlDeckOf(snapshot(doc))?.slides[1]?.html).toBe("<h2>Plan</h2><p>Three plays this year</p>");
  });
});
