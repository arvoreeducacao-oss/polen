import { describe, expect, it } from "vitest";
import { appGlyphSvg, appIconSvg } from "./app-glyphs.ts";
import { appGlyphs } from "./apps.ts";

describe("the glyphs an installed app can wear", () => {
  it("draws every glyph on the list with the ink it is given", () => {
    for (const glyph of appGlyphs) {
      const svg = appGlyphSvg(glyph, "#000000");
      expect(svg).toMatch(/^<svg [^>]*viewBox="0 0 256 256"><path fill="#000000" d="M[^"]+"\/><\/svg>$/);
    }
  });

  it("never lets the ink break the drawing", () => {
    expect(appGlyphSvg("bell", 'red"/><script>alert(1)</script>')).toBe(appGlyphSvg("bell", "#000000"));
    expect(appIconSvg({ glyph: "bell", color: "#2E6B47" }, "tile", "url(#x)")).toContain('fill="#FFFFFF"');
  });

  it("puts the glyph on a tile of the app's color, and never lets the color break the drawing", () => {
    expect(appIconSvg({ glyph: "timer", color: "#2E6B47" }, "mac")).toContain('fill="#2E6B47"');
    const hostile = appIconSvg({ glyph: "timer", color: '"/><script>alert(1)</script>' }, "tile");
    expect(hostile).not.toContain("<script>");
  });

  it("draws the tile the way the web does: a light from the top left, round corners and a glyph half its size", () => {
    const svg = appIconSvg({ glyph: "timer", color: "#2E6B47" }, "tile");
    expect(svg).toContain('rx="256"');
    expect(svg).toContain('fill="url(#light)"');
    expect(svg).toContain('stop-color="#FFFFFF" stop-opacity="0.16"');
    expect(svg).toContain(`scale(${532 / 256})`);
  });

  it("leaves the Mac's margin around the tile and fills the canvas elsewhere", () => {
    expect(appIconSvg({ glyph: "timer", color: "#2E6B47" }, "mac")).toContain('<rect x="100" y="100" width="824"');
    expect(appIconSvg({ glyph: "timer", color: "#2E6B47" }, "tile")).toContain('<rect x="0" y="0" width="1024"');
  });
});
