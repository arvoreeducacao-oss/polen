import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../lib/i18n.tsx";
import { DeckPrintPages, printDocument } from "./export-pdf.tsx";
import { fileIdFromSource } from "./images.ts";
import { northwindDeck } from "./test-deck.ts";

describe("print document", () => {
  const base = { pages: "<section>page</section>", css: ".deck-slide{}", font: "data:font/woff2;base64,AAAA" };

  it("sizes every page to one slide, or a taller page when notes go along", () => {
    expect(printDocument({ ...base, title: "Q3", withNotes: false })).toContain("@page{size:1280px 720px;margin:0}");
    expect(printDocument({ ...base, title: "Q3", withNotes: true })).toContain("@page{size:1280px 980px;margin:0}");
  });

  it("loads nothing from outside and escapes the title", () => {
    const html = printDocument({ ...base, title: "Q3 <kickoff> & plan", withNotes: false });
    expect(html).toContain("default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:");
    expect(html).toContain("<title>Q3 &lt;kickoff&gt; &amp; plan</title>");
    expect(html).toContain('src:url(data:font/woff2;base64,AAAA) format("woff2")');
    expect(html).toContain("<body><section>page</section></body>");
  });
});

describe("DeckPrintPages", () => {
  it("puts the speaker notes under each slide only when asked", () => {
    const render = (withNotes: boolean) =>
      renderToStaticMarkup(
        <I18nProvider locale="en">
          <DeckPrintPages deck={northwindDeck()} withNotes={withNotes} />
        </I18nProvider>,
      );
    const withNotes = render(true);
    expect(withNotes.match(/class="deck-print-page with-notes"/g)).toHaveLength(6);
    expect(withNotes).toContain("<p>Ask each owner for one first meeting.</p>");
    expect(render(false)).not.toContain("Ask each owner");
  });
});

describe("fileIdFromSource", () => {
  it("reads the Pólen file id from an image address and ignores anything else", () => {
    expect(fileIdFromSource("/api/files/file_abc123")).toBe("file_abc123");
    expect(fileIdFromSource("https://tracker.example/pixel.png")).toBeNull();
  });
});
