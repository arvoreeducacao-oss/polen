import { HtmlDeck } from "@polen/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  DeckFrame,
  deckRenderCommand,
  deckShowCommand,
  emptyDeckFrameAssets,
  type DeckFrameView,
} from "./deck-frame.tsx";

const deck = HtmlDeck.parse({
  schemaVersion: 1,
  css: "h1{font-size:120px}",
  slides: [
    { id: "s_cover1", html: "<h1>Northwind Q3</h1>", notes: "Say hello." },
    { id: "s_plays1", html: '<p data-step="1">Expand</p>' },
  ],
});

const view: DeckFrameView = {
  index: 1,
  step: 1,
  play: true,
  mode: "present",
  editable: false,
  badges: false,
  transition: null,
};

describe("DeckFrame", () => {
  it("loads the slides in a frame that may run only its own script", () => {
    const html = renderToStaticMarkup(
      <DeckFrame deck={deck} view={view} assets={emptyDeckFrameAssets} title="Northwind Q3" className="frame" />,
    );
    expect(html).toBe(
      '<iframe class="frame" style="color-scheme:light" title="Northwind Q3" src="/api/deck-frame" sandbox="allow-scripts" referrerPolicy="no-referrer"></iframe>',
    );
  });

  it("sends the theme and each slide's HTML, never the notes", () => {
    const image = new Blob(["x"], { type: "image/png" });
    const command = deckRenderCommand(deck, { images: { file_0123456789abcdef: image }, fonts: [] });
    expect(command).toEqual({
      type: "polen:deck:render",
      css: "h1{font-size:120px}",
      slides: [{ html: "<h1>Northwind Q3</h1>" }, { html: '<p data-step="1">Expand</p>' }],
      images: { file_0123456789abcdef: image },
      fonts: [],
    });
    expect(JSON.stringify(command)).not.toContain("Say hello");
    expect(deckShowCommand(view)).toEqual({ type: "polen:deck:show", ...view });
  });

  it("gives the frame a size other than a slide's when one is passed, and asks for layers", () => {
    const command = deckRenderCommand(deck, emptyDeckFrameAssets, { width: 375, height: 812 });
    expect(command).toMatchObject({ type: "polen:deck:render", size: { width: 375, height: 812 } });
    expect(deckRenderCommand(deck, emptyDeckFrameAssets)).not.toHaveProperty("size");
    expect(deckRenderCommand(deck, emptyDeckFrameAssets, { width: 375, height: 812 }, [1330])).toMatchObject({
      slides: [{ html: "<h1>Northwind Q3</h1>", height: 1330 }, { html: '<p data-step="1">Expand</p>' }],
    });
    expect(deckShowCommand({ ...view, mode: "slide", editable: true, layers: true })).toMatchObject({
      type: "polen:deck:show",
      layers: true,
    });
  });
});
