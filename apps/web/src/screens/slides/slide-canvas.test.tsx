import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../lib/i18n.tsx";
import { SlideCanvas } from "./slide-canvas.tsx";
import { northwindDeck } from "./test-deck.ts";

function render(index: number): string {
  return renderToStaticMarkup(
    <I18nProvider locale="en">
      <SlideCanvas deck={northwindDeck()} index={index} label={`Slide ${index + 1}`} />
    </I18nProvider>,
  );
}

describe("SlideCanvas", () => {
  it("draws the texts of a three column slide with their styles", () => {
    const html = render(2);
    expect(html).toContain("Three plays for Q3");
    expect(html).toContain("Expand in accounts");
    expect(html).toContain("<strong>$300K</strong>");
    expect(html).toContain("3 / 6");
    expect(html).toContain("Northwind · July 8");
    expect(html).not.toContain("Open with the renewal list");
  });

  it("draws the chart as an accessible SVG", () => {
    const html = render(3);
    expect(html).toContain('role="img"');
    expect(html).toContain("Pipeline: Qualified $4.8M");
    expect(html).toContain("<rect");
  });

  it("keeps safe links and turns unsafe ones into text", () => {
    const html = render(4);
    expect(html).toContain('href="https://northwind.example/renewals"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain("javascript:");
  });

  it("renders nothing for a slide that does not exist", () => {
    expect(render(40)).toBe("");
  });
});
