import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ReactNode } from "react";
import { I18nProvider } from "../../../lib/i18n.tsx";
import type { DeckPerson } from "../../work/editable/presentation/deck-presence.ts";
import { DeckEditor } from "../deck-editor.tsx";
import { northwindDeck } from "../test-deck.ts";
import { SlidePeople, ThumbPeople } from "./deck-people.tsx";

const bruno: DeckPerson = {
  key: "2",
  user: { name: "Bruno Lima", personId: "p_bruno", hue: "rose", color: "#d0587e" },
  slideId: "s_web0003",
  selected: ["heading"],
};

const model: DeckPerson = {
  key: "3",
  user: { name: "Northwind assistant", personId: "p_model", hue: "honey", color: "#d6a23a", model: true },
  slideId: "s_web0003",
  selected: ["heading", "e_missing"],
};

function html(node: ReactNode): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider locale="en">{node}</I18nProvider>
    </QueryClientProvider>,
  );
}

describe("people on a presentation", () => {
  it("puts the faces of who is on a slide on its thumbnail and names them for screen readers", () => {
    const markup = html(
      <DeckEditor
        deck={northwindDeck()}
        title="Q3 sales kickoff"
        onChange={() => undefined}
        initialSlideId="s_web0001"
        people={[bruno, model]}
      />,
    );
    expect(markup.match(/class="deck-thumb-face"/g)).toHaveLength(2);
    expect(markup).toContain("Slide 3 of 6. Here: Bruno, ");
  });

  it("outlines the piece each person selected, one outline per piece with every name on it", () => {
    const frames = new Map([["heading", { x: 96, y: 48, w: 1088, h: 204 }]]);
    const markup = html(<SlidePeople people={[bruno, model]} scale={0.5} frameOf={(id) => frames.get(id) ?? null} />);
    expect(markup.match(/class="deck-person"/g)).toHaveLength(1);
    expect(markup).toContain("left:48px;top:24px;width:544px;height:102px");
    expect(markup).toContain(">Bruno</span>");
    expect(markup).toContain('class="deck-person-name model"');
  });

  it("puts the faces where a design screen asks, and nothing when nobody is there", () => {
    const markup = html(
      <ThumbPeople people={[model]} className="design-frame-people" style={{ left: 420, top: 16 }} />,
    );
    expect(markup).toContain('class="design-frame-people"');
    expect(markup).toContain("left:420px;top:16px");
    expect(markup.match(/class="deck-thumb-face"/g)).toHaveLength(1);
    expect(html(<ThumbPeople people={[]} />)).toBe("");
  });

  it("draws nothing before the slide has a size", () => {
    expect(html(<SlidePeople people={[bruno]} scale={0} frameOf={() => null} />)).toBe("");
  });
});
