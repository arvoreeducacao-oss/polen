import { describe, expect, it } from "vitest";
import { DeckError, blankDeck, parseDeck } from "./deck.ts";
import { kickoffDeckInput, sequentialSlideIds } from "./fixtures.ts";
import { applyDeckOps, deckFromModelInput } from "./ops.ts";
import { deckToModelView, deckToSearchText, slideHiddenFields, slideVisibleItems } from "./view.ts";

function kickoff() {
  return deckFromModelInput(kickoffDeckInput, sequentialSlideIds());
}

describe("deckToModelView", () => {
  it("lists each slide with the paths the edit tool takes", () => {
    const view = deckToModelView(kickoff());
    expect(view.startsWith('Theme: moss. Footer: "Northwind · July 8". 6 slides.')).toBe(true);
    expect(view).toContain(
      [
        "Slide 3 · three_columns",
        "  title: Three plays for Q3",
        "  items.1.heading: Expand in accounts",
        "  items.1.body: The 40 accounts that renew before December.",
      ].join("\n"),
    );
    expect(view).toContain("  notes: Open with the renewal list.");
    expect(view).toContain("  items.2.value: 45 days");
    expect(view).toContain(
      [
        '  chart: column, prefix "$", suffix "M"',
        "    categories: Qualified | Demo done | Proposal | Negotiation",
        '    series 1 "Pipeline": 4.8 | 3.1 | 1.9 | 0.9',
      ].join("\n"),
    );
    expect(view).toContain("  table.rows.2: Win back | Diego Rocha | ");
  });

  it("names a slide transition only when there is one", () => {
    const deck = applyDeckOps(kickoff(), [{ op: "update_slide", index: 2, slide: { transition: "wipe" } }]);
    const view = deckToModelView(deck);
    expect(view).toContain("  transition: wipe");
    expect(view.match(/transition:/g)).toHaveLength(1);
  });

  it("indents the lines of a multi-line text and says what the layout hides", () => {
    const deck = applyDeckOps(kickoff(), [
      { op: "update_slide", index: 1, slide: { body: "- One\n- Two" } },
      { op: "update_slide", index: 6, slide: { layout: "bullets" } },
    ]);
    const view = deckToModelView(deck);
    expect(view).toContain("  kept but not shown by this layout: body");
    expect(view).toContain(
      "Slide 6 · bullets\n  title: Thank you\n  body: \n  kept but not shown by this layout: subtitle",
    );
    const bullets = applyDeckOps(kickoff(), [{ op: "update_slide", index: 2, slide: { layout: "bullets" } }]);
    expect(deckToModelView(bullets)).toContain(
      "  body: - $2.4M: in new annual contracts\n    - 45 days: average sales cycle, down from 58",
    );
  });
});

describe("deckToSearchText", () => {
  it("joins every text without Markdown", () => {
    const deck = applyDeckOps(kickoff(), [{ op: "set_text", index: 1, path: "title", text: "Close **$2.4M**" }]);
    const text = deckToSearchText(deck);
    expect(text).toContain("Close $2.4M");
    expect(text).toContain("Marta Silva");
    expect(text).toContain("Negotiation");
    expect(text).toContain("Open with the renewal list.");
    expect(text).not.toContain("**");
  });
});

describe("slide helpers", () => {
  it("shows only as many items as the layout has room for", () => {
    const deck = applyDeckOps(kickoff(), [{ op: "update_slide", index: 3, slide: { layout: "two_columns" } }]);
    expect(slideVisibleItems(deck.slides[2]!).map((item) => item.heading)).toEqual([
      "Expand in accounts",
      "Win back on price",
    ]);
    expect(slideHiddenFields(deck.slides[2]!)).toEqual([]);
  });
});

describe("parseDeck", () => {
  it("refuses content that is not a deck", () => {
    expect(() => parseDeck("# Q3 kickoff")).toThrow(DeckError);
    expect(() => parseDeck(JSON.stringify({ schemaVersion: 1, slides: [] }))).toThrow(DeckError);
    const deck = blankDeck("s_first1");
    const duplicated = { ...deck, slides: [...deck.slides, ...deck.slides] };
    expect(() => parseDeck(JSON.stringify(duplicated))).toThrow("is used by another slide");
  });
});
