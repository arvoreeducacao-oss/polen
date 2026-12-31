import { describe, expect, it } from "vitest";
import { Deck, HtmlDeck } from "@polen/shared";
import { htmlSlideAnchorOf, liveHtmlSlidesOf, liveSlidesOf, slideAnchorOf } from "./slide-comments.ts";

const deck = Deck.parse({
  schemaVersion: 1,
  slides: [
    { id: "s_cover00001", layout: "title", title: "Northwind review" },
    {
      id: "s_results01",
      layout: "big_numbers",
      title: "Quarter results",
      items: [{ value: "+18%", body: "readers" }],
      elements: [{ id: "e_badge0001", kind: "shape", frame: { x: 10, y: 10, w: 200, h: 80 } }],
    },
  ],
});

const html = HtmlDeck.parse({
  schemaVersion: 1,
  slides: [{ id: "s_intro0001", html: "<section><h2>Agenda</h2><p>Three things</p></section>" }],
});

describe("slide comment targets", () => {
  it("lists every slide with its position and the kind of each piece", () => {
    const live = liveSlidesOf(deck);
    expect(live.get("s_cover00001")).toEqual({ index: 0, pieces: new Map([["cover", "title"]]) });
    expect(live.get("s_results01")?.index).toBe(1);
    expect(live.get("s_results01")?.pieces.get("items.1")).toBe("item");
    expect(live.get("s_results01")?.pieces.get("e_badge0001")).toBe("shape");
    expect(liveHtmlSlidesOf(html).get("s_intro0001")?.index).toBe(0);
  });

  it("anchors the slide, or the piece with what it says, and drops a piece the slide lacks", () => {
    expect(slideAnchorOf(deck, "s_results01", null)).toEqual({ slide: "s_results01", title: "Quarter results" });
    expect(slideAnchorOf(deck, "s_results01", "items.1")).toEqual({
      slide: "s_results01",
      title: "Quarter results",
      piece: { id: "items.1", label: "+18%" },
    });
    expect(slideAnchorOf(deck, "s_results01", "chart")).toEqual({ slide: "s_results01", title: "Quarter results" });
    expect(slideAnchorOf(deck, "s_missing01", null)).toBeNull();
  });

  it("anchors a piece of an HTML slide by its place in the slide", () => {
    const slide = html.slides[0]!;
    expect(htmlSlideAnchorOf(slide, null)).toEqual({ slide: "s_intro0001", title: "Agenda" });
    expect(htmlSlideAnchorOf(slide, { path: "0.1", selector: "p", label: "  Three\n things " })).toEqual({
      slide: "s_intro0001",
      title: "Agenda",
      piece: { element: { path: "0.1", selector: "p", label: "Three things", html: "" }, label: "Three things" },
    });
  });
});
