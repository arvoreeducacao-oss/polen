import { HtmlDeck, htmlDeckSlideCss } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { deckExportAssets, deckExportCss, deckFontCss, withFileData, type DeckExportAssets } from "./deck-export.ts";
import { blobToDataUrl, pptxTransition, writeImagePptx } from "./deck-pptx.ts";

const deck = HtmlDeck.parse({
  schemaVersion: 1,
  css: ".cover{background:url(moss-file:file_0123456789abcdef) center/cover} h1{font-family:Fraunces}",
  slides: [
    { id: "s_cover1", html: '<section class="cover"><h1>Northwind Q3</h1></section>', notes: "Say hello." },
    { id: "s_plays1", html: '<p data-step="1">Expand</p>', transition: "zoom" },
    { id: "s_close1", html: "<h1>Thank you</h1>", transition: "push" },
  ],
});

const assets: DeckExportAssets = {
  fontCss: '@font-face{font-family:"Fraunces"}',
  files: new Map([["file_0123456789abcdef", "data:image/png;base64,AAAA"]]),
};

describe("deck export", () => {
  it("swaps Pólen files for their data and blanks files it could not load", () => {
    expect(withFileData('<img src="moss-file:file_0123456789abcdef">', assets.files)).toBe(
      '<img src="data:image/png;base64,AAAA">',
    );
    expect(withFileData('<img src="moss-file:file_fedcba9876543210">', assets.files)).toBe('<img src="data:,">');
  });

  it("embeds only the fonts a deck uses, from the bundled files", async () => {
    const requested: string[] = [];
    const css = await deckFontCss(["Fraunces"], async (url) => {
      requested.push(url);
      return "data:font/woff2;base64,AAAA";
    });
    expect(requested).toHaveLength(2);
    expect(css).toContain('@font-face{font-family:"Fraunces";font-style:normal;font-weight:100 900;');
    expect(css).toContain("font-style:italic");
    expect(await deckFontCss(["Fraunces"], async () => null)).toBe("");
  });

  it("embeds a company font from the skill that brings it", async () => {
    const requested: string[] = [];
    const css = await deckFontCss(
      [],
      async (url) => {
        requested.push(url);
        return "data:font/woff2;base64,BBBB";
      },
      [{ family: "Northwind Sans", weight: "700", style: "normal", skillId: "skl-brand00", sha256: "a".repeat(64) }],
    );
    expect(requested).toEqual([`/api/company/me/skills/skl-brand00/files/${"a".repeat(64)}`]);
    expect(css).toBe(
      '@font-face{font-family:"Northwind Sans";font-style:normal;font-weight:700;src:url(data:font/woff2;base64,BBBB)}',
    );
  });

  it("draws a company's own Fraunces instead of the bundled one", async () => {
    const requested: string[] = [];
    const exported = await deckExportAssets(deck, {
      loadImage: async () => null,
      loadFont: async (url) => {
        requested.push(url);
        return "data:font/woff2;base64,CCCC";
      },
      companyFonts: [
        { family: "Fraunces", weight: "100 900", style: "normal", skillId: "skl-brand00", sha256: "b".repeat(64) },
      ],
    });
    expect(requested).toEqual([`/api/company/me/skills/skl-brand00/files/${"b".repeat(64)}`]);
    expect(exported.fontCss).toBe(
      '@font-face{font-family:"Fraunces";font-style:normal;font-weight:100 900;src:url(data:font/woff2;base64,CCCC)}',
    );
  });

  it("styles the slides in their final state, theme last", () => {
    const css = deckExportCss(deck, assets);
    expect(css.indexOf('@font-face{font-family:"Fraunces"}')).toBe(0);
    expect(css).toContain("animation-duration:0s!important");
    expect(css.indexOf(htmlDeckSlideCss)).toBeGreaterThan(0);
    expect(
      css.endsWith(".cover{background:url(data:image/png;base64,AAAA) center/cover} h1{font-family:Fraunces}"),
    ).toBe(true);
  });
});

describe("PowerPoint of pictures", () => {
  it("maps transitions PowerPoint lacks to a fade", () => {
    expect(pptxTransition("zoom")).toBe("fade");
    expect(pptxTransition("push")).toBe("push");
    expect(pptxTransition("none")).toBe("none");
  });

  it("puts one full-slide picture and the notes on every slide", async () => {
    const { strFromU8, unzipSync } = await import("fflate");
    const pixel = new Blob([new Uint8Array([255, 216, 255, 224, 0, 16])], { type: "image/jpeg" });
    expect(await blobToDataUrl(pixel)).toBe("data:image/jpeg;base64,/9j/4AAQ");
    const bytes = await writeImagePptx(deck, [pixel, pixel, pixel], { title: "Q3 sales kickoff" });
    const files = unzipSync(bytes);
    const names = Object.keys(files);
    expect(names.filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))).toHaveLength(3);
    expect(names.filter((name) => /^ppt\/media\/.+/.test(name))).toHaveLength(3);
    const notes = names.filter((name) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(name));
    expect(notes.some((name) => strFromU8(files[name] as Uint8Array).includes("Say hello."))).toBe(true);
    expect(strFromU8(files["ppt/slides/slide2.xml"] as Uint8Array)).toContain("<p:fade/>");
    expect(strFromU8(files["ppt/slides/slide3.xml"] as Uint8Array)).toContain('<p:push dir="l"/>');
    expect(strFromU8(files["ppt/slides/slide1.xml"] as Uint8Array)).not.toContain("<p:transition");
  });
});
