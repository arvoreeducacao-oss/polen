import type { HtmlDeckFrameInspect } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { boxShorthand, cssText, firstFamily, inspectFacts, selectionTrail } from "./inspect.ts";

const button: HtmlDeckFrameInspect = {
  styles: {
    display: "inline-flex",
    "padding-top": "0px",
    "padding-right": "18px",
    "padding-bottom": "0px",
    "padding-left": "18px",
    "border-top-left-radius": "999px",
    "border-top-right-radius": "999px",
    "border-bottom-right-radius": "999px",
    "border-bottom-left-radius": "999px",
    "border-top-width": "0px",
    "border-top-style": "none",
    "border-top-color": "rgb(31, 29, 24)",
    "background-color": "rgb(255, 193, 26)",
    "background-image": "none",
    color: "rgb(31, 29, 24)",
    "font-family": '"Figtree", system-ui, sans-serif',
    "font-weight": "650",
    "font-size": "15px",
    "line-height": "20px",
    "letter-spacing": "normal",
    gap: "normal",
    opacity: "1",
    "box-shadow": "none",
  },
  tokens: [
    { name: "--honey", color: "rgb(255, 193, 26)" },
    { name: "--ink", color: "rgb(31, 29, 24)" },
  ],
  html: '<button class="primary">Create path</button>',
};

describe("inspect", () => {
  it("writes four sides the short way", () => {
    expect(boxShorthand([0, 18, 0, 18])).toBe("0 18");
    expect(boxShorthand([8, 8, 8, 8])).toBe("8");
    expect(boxShorthand([4, 8, 12, 8])).toBe("4 8 12");
    expect(boxShorthand([1, 2, 3, 4])).toBe("1 2 3 4");
    expect(boxShorthand([1.234, 0, 1.234, 0])).toBe("1.23 0");
  });

  it("keeps only the first font family, without quotes", () => {
    expect(firstFamily('"Figtree", system-ui')).toBe("Figtree");
    expect(firstFamily("Inter")).toBe("Inter");
  });

  it("reads measures, distances, text, the tokens behind each color and the CSS of a piece", () => {
    const facts = inspectFacts(
      { rect: { x: 1260, y: 40, w: 148, h: 40 }, text: true },
      { width: 1440, height: 900 },
      button,
    );
    expect(facts).toMatchObject({
      size: "148 × 40",
      padding: "0 18",
      radius: "999",
      border: null,
      toTop: 40,
      toEdge: 32,
      font: "Figtree 650",
      textSize: "15 / 20",
    });
    expect(facts.tokens).toEqual([
      { name: "--honey", color: "rgb(255, 193, 26)", role: "background" },
      { name: "--ink", color: "rgb(31, 29, 24)", role: "text" },
    ]);
    expect(cssText(facts.css)).toBe(
      [
        "display: inline-flex;",
        "padding: 0 18px;",
        "border-radius: 999px;",
        "background: var(--honey);",
        "color: var(--ink);",
        "font: 650 15px/20px Figtree;",
      ].join("\n"),
    );
  });

  it("leaves text out of a box, and shows a border and a color with no token as they are", () => {
    const facts = inspectFacts(
      { rect: { x: 24, y: 100, w: 300, h: 80 }, text: false },
      { width: 375, height: 812 },
      {
        ...button,
        styles: {
          ...button.styles,
          display: "block",
          "border-top-width": "1px",
          "border-top-style": "solid",
          "border-top-color": "rgb(200, 200, 200)",
          "background-color": "rgba(0, 0, 0, 0)",
          "border-top-left-radius": "12px",
          "border-top-right-radius": "12px",
          "border-bottom-right-radius": "0px",
          "border-bottom-left-radius": "0px",
        },
      },
    );
    expect(facts.font).toBeNull();
    expect(facts.border).toBe("1 solid");
    expect(facts.radius).toBe("12 12 0 0");
    expect(facts.toEdge).toBe(24);
    expect(facts.tokens).toEqual([]);
    expect(cssText(facts.css)).toBe(
      ["padding: 0 18px;", "border-radius: 12px 12px 0 0;", "border: 1px solid rgb(200, 200, 200);"].join("\n"),
    );
  });

  it("walks from the outermost known layer down to the piece, and ends at the piece even before the layers arrive", () => {
    const layers = [
      { path: "1", label: "Header" },
      { path: "1.2", label: "Create path" },
      { path: "3", label: "Students" },
    ];
    expect(selectionTrail("1.2", "Create path", layers)).toEqual([
      { path: "1", label: "Header" },
      { path: "1.2", label: "Create path" },
    ]);
    expect(selectionTrail("1.2", "Create path", [])).toEqual([{ path: "1.2", label: "Create path" }]);
  });
});
