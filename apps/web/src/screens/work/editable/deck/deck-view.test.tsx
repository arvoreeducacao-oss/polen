import { HtmlDeck, serializeEditableContent } from "@polen/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../../../lib/i18n.tsx";
import { deckFontFiles } from "../../../deck/deck-fonts.ts";
import { editableKindViewFor } from "../registry.ts";
import { elementKey, elementTarget, toolbarPlace } from "../../../deck/selection.ts";
import HtmlDeckEditor, { withSlide } from "./editor.tsx";
import { deckView } from "./index.ts";
import HtmlDeckPresenter, { clampMove } from "./presenter.tsx";
import { brand } from "@polen/shared/brand";

const deck = HtmlDeck.parse({
  schemaVersion: 1,
  css: ".moss-slide{font-family:Fraunces,serif}",
  slides: [
    { id: "s_cover1", html: "<h1>Northwind Q3</h1>" },
    {
      id: "s_plays1",
      html: '<div data-step="1">Expand</div><div data-step="2">Win back</div>',
      notes: "One click per play.",
    },
  ],
});

const props = {
  artifactId: "art_deck1",
  version: 3,
  title: "Q3 sales kickoff",
  readOnly: false,
  theme: "light" as const,
  onChange: () => undefined,
  onAskPolen: () => undefined,
};

describe("deck view", () => {
  it("is registered for the deck kind with a presenter, a PDF to print and a PowerPoint of pictures", () => {
    expect(editableKindViewFor("deck")).toBe(deckView);
    expect(deckView.exporters.map((exporter) => [exporter.id, exporter.extension, exporter.delivery])).toEqual([
      ["pdf", "pdf", "print"],
      ["pptx", "pptx", "download"],
    ]);
    expect(deckView.Presenter).not.toBeNull();
  });

  it("shows every slide as a thumbnail, the current slide and its notes", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <HtmlDeckEditor {...props} content={deck} />
      </I18nProvider>,
    );
    expect(html.match(/class="html-deck-thumb[ "]/g)).toHaveLength(2);
    expect(html).toContain('aria-label="Slide 2"');
    expect(html).toContain("Slide 1 of 2");
    expect(html).toContain(`Ask ${brand.name} about slide 1`);
    expect(html).toContain("Ask for a slide");
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).not.toContain("One click per play.");
  });

  it("hides what changes the deck when it is read only", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="pt-BR">
        <HtmlDeckEditor {...props} readOnly content={deck} />
      </I18nProvider>,
    );
    expect(html).not.toContain("Desfazer");
    expect(html).not.toContain("Pedir um slide");
    expect(html).toContain(`Perguntar ao ${brand.name} sobre o slide 1`);
  });

  it("offers no asking where nobody can ask, such as a Drive preview", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <HtmlDeckEditor {...props} readOnly onAskPolen={null} content={deck} />
      </I18nProvider>,
    );
    expect(html).not.toContain(`Ask ${brand.name} about slide 1`);
    expect(html).not.toContain("Ask for a slide");
    expect(html).not.toContain("html-deck-notes");
    expect(html).toContain("Slide 1 of 2");
  });

  it("opens stored content through the kind view", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <deckView.Editor {...props} raw={serializeEditableContent(deck)} onChange={() => undefined} />
      </I18nProvider>,
    );
    expect(html).not.toContain('role="alert"');
  });
});

describe("deck editor helpers", () => {
  it("names a selected element so the AI can find it in the slide", () => {
    expect(elementTarget("s_plays1", { selector: "div.card", label: "Win back on price" })).toBe(
      's_plays1 div.card "Win back on price"',
    );
    expect(elementTarget("s_plays1", { selector: "img.hero", label: "" })).toBe("s_plays1 img.hero");
    expect(elementTarget("s_plays1", { selector: "p", label: "x".repeat(300) })).toHaveLength(73);
    expect(elementKey({ tag: "img" })).toBe("deck.element.image");
    expect(elementKey({ tag: "svg" })).toBe("deck.element.drawing");
    expect(elementKey({ tag: "div" })).toBeNull();
  });

  it("changes one slide and keeps the others", () => {
    const next = withSlide(deck, "s_plays1", { notes: "Slow down." });
    expect(next.slides[1]?.notes).toBe("Slow down.");
    expect(next.slides[0]).toBe(deck.slides[0]);
  });

  it("puts the element toolbar below the element, or above it near the bottom", () => {
    const stage = { width: 960, height: 540 };
    expect(toolbarPlace({ x: 100, y: 100, w: 400, h: 100 }, 0.5, stage)).toEqual({ top: 110, left: 50 });
    expect(toolbarPlace({ x: 1200, y: 900, w: 500, h: 150 }, 0.5, stage)).toEqual({ top: 402, right: 110 });
    expect(toolbarPlace({ x: 0, y: 0, w: 1920, h: 1080 }, 0.5, stage)).toEqual({ top: 492, left: 10 });
  });

  it("bundles a font file for every font the guide offers", () => {
    for (const files of Object.values(deckFontFiles)) {
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) expect(file.url).toMatch(/\.woff2/);
    }
  });
});

describe("deck presenter", () => {
  it("opens on the slide being edited, in the audience view with its controls", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <HtmlDeckPresenter title="Q3" content={deck} theme="dark" startTarget="s_plays1" onExit={() => undefined} />
      </I18nProvider>,
    );
    expect(html).toContain("2 / 2");
    expect(html).toContain("Slide 2 of 2, Build 0 of 2");
    expect(html).toContain("Presenter view");
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).not.toContain("One click per play.");
  });

  it("keeps the position inside the deck when slides go away", () => {
    const single = HtmlDeck.parse({ schemaVersion: 1, slides: [{ id: "s_only1", html: "<h1>One</h1>" }] });
    expect(clampMove(single, { index: 1, step: 2, play: true, transition: null })).toEqual({
      index: 0,
      step: 0,
      play: true,
      transition: null,
    });
  });
});
