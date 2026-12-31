import { HtmlDeck, htmlDeckFonts, htmlDeckFontsUsed, htmlDeckSlideSteps } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { artifactInstructions } from "../artifacts/tools.ts";
import { deckInstructions } from "../editable/deck/deck-kind.ts";
import {
  designPrinciples,
  pageDesignGuide,
  slideDesignInstructions,
  slideReferenceDeck,
  slideReferenceExample,
} from "./design-guide.ts";

describe("design guide", () => {
  it("covers hierarchy, grid, space, contrast, color, type, charts, motion and the company's brand", () => {
    const text = designPrinciples.join("\n");
    for (const topic of [
      "One focal point",
      "Grid",
      "Space",
      "4.5:1",
      "one accent",
      "two families",
      "inline SVG",
      "easing",
      "describe its brand",
    ]) {
      expect(text).toContain(topic);
    }
  });

  it("carries a reference deck that is a valid deck using only the bundled fonts", () => {
    const deck = HtmlDeck.parse({
      schemaVersion: 1,
      css: slideReferenceDeck.css,
      slides: slideReferenceDeck.slides.map((slide, at) => ({
        id: `s_ref${at + 1}`,
        html: slide.html,
        notes: slide.notes,
      })),
    });
    expect(deck.slides).toHaveLength(4);
    expect(htmlDeckSlideSteps(deck.slides[2]?.html ?? "")).toBe(3);
    expect(htmlDeckFontsUsed(deck)).toEqual(["Figtree", "JetBrains Mono"]);
    expect(htmlDeckFontsUsed(deck).every((font) => (htmlDeckFonts as readonly string[]).includes(font))).toBe(true);
    for (const slide of deck.slides) {
      expect(slide.html).not.toMatch(/<script|https?:/);
    }
  });

  it("writes the reference deck so the model reads every slide's html as a JSON string", () => {
    const lines = slideReferenceExample.split("\n");
    expect(lines).toHaveLength(6);
    expect(JSON.parse(lines[1]?.slice("css: ".length) ?? "")).toBe(slideReferenceDeck.css);
    expect(lines[5]).toContain('notes "Pause, then ask for the five names."');
  });

  it("is part of what the model reads for slides and for pages", () => {
    expect(deckInstructions).toContain(slideDesignInstructions);
    const artifacts = artifactInstructions([]);
    for (const line of pageDesignGuide) expect(artifacts).toContain(line);
  });
});
