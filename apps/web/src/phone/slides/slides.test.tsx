import { HtmlDeck } from "@polen/shared";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../lib/i18n.tsx";
import { DeckEditor } from "../../screens/slides/deck-editor.tsx";
import { DeckPresenter } from "../../screens/slides/presenter.tsx";
import { northwindDeck } from "../../screens/slides/test-deck.ts";
import HtmlDeckEditor from "../../screens/work/editable/deck/editor.tsx";
import HtmlDeckPresenter from "../../screens/work/editable/deck/presenter.tsx";
import { PhoneStage } from "./presenter-view.tsx";
import { SlidesPlace } from "./slides-place.tsx";

const nothing = () => undefined;

const made = HtmlDeck.parse({
  schemaVersion: 1,
  slides: [
    { id: "s_cover1", html: "<h1>Northwind Q3</h1>", notes: "Say hello first." },
    { id: "s_plays1", html: '<h2>Plays</h2><div data-step="1">Expand</div>', notes: "" },
  ],
});

function render(children: ReactNode): string {
  return renderToStaticMarkup(
    <I18nProvider locale="en">
      <PhoneStage>
        <SlidesPlace onPresent={nothing} onAsk={null} onComment={null} onCount={nothing}>
          {children}
        </SlidesPlace>
      </PhoneStage>
    </I18nProvider>,
  );
}

describe("the slides of a presentation on the phone", () => {
  it("lists the slides made with HTML instead of the editor", () => {
    const html = render(
      <HtmlDeckEditor
        artifactId="art_deck1"
        version={1}
        title="Q3"
        content={made}
        readOnly={false}
        theme="light"
        onChange={nothing}
        onAskPolen={null}
      />,
    );
    expect(html.match(/class="ph-slide"/g)).toHaveLength(2);
    expect(html).toContain("Slide 1, Northwind Q3. Present from here");
    expect(html).not.toContain("html-deck-stage");
  });

  it("lists the slides of the other kind of presentation", () => {
    const deck = northwindDeck();
    const html = render(<DeckEditor deck={deck} title="Kickoff" onChange={nothing} />);
    expect(html.match(/class="ph-slide"/g)).toHaveLength(deck.slides.length);
    expect(html).not.toContain("deck-editor");
  });
});

describe("presenting on the phone", () => {
  it("shows the notes, the place and what comes next", () => {
    const html = render(
      <HtmlDeckPresenter title="Q3" content={made} theme="dark" startTarget="s_cover1" onExit={nothing} />,
    );
    expect(html).toContain("Say hello first.");
    expect(html).toContain("1 of 2");
    expect(html).toContain("Next slide");
    expect(html).toContain("Plays");
    expect(html).not.toContain("deck-present-btn");
  });

  it("ends on the last slide", () => {
    const deck = northwindDeck();
    const html = render(<DeckPresenter deck={deck} startIndex={deck.slides.length - 1} onClose={nothing} managed />);
    expect(html).toContain("This is the last slide");
  });
});
