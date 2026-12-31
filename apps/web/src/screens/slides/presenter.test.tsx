import { applyDeckOps } from "@polen/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../lib/i18n.tsx";
import { DeckPresenter } from "./presenter.tsx";
import { northwindDeck } from "./test-deck.ts";

describe("DeckPresenter", () => {
  it("renders in place when the host owns the full screen, starting on the given slide", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <DeckPresenter deck={northwindDeck()} startIndex={2} onClose={() => undefined} managed />
      </I18nProvider>,
    );
    expect(html).toContain('class="deck-present"');
    expect(html).toContain("Slide 3 of 6");
    expect(html).toContain("Three plays for Q3");
    expect(html).toContain("Presenter view");
  });

  it("shows only the current slide on the stage until the person moves", () => {
    const deck = applyDeckOps(northwindDeck(), [{ op: "set_deck", transition: "fade" }]);
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <DeckPresenter deck={deck} startIndex={1} onClose={() => undefined} managed />
      </I18nProvider>,
    );
    expect(html.match(/class="deck-present-layer in"/g)).toHaveLength(1);
    expect(html).not.toContain("deck-present-layer out");
    expect(html).not.toContain("data-transition");
  });

  it("keeps the start inside the deck", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <DeckPresenter deck={northwindDeck()} startIndex={40} onClose={() => undefined} managed />
      </I18nProvider>,
    );
    expect(html).toContain("Slide 6 of 6");
  });
});
