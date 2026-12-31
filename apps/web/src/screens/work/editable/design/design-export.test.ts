import { Design } from "@polen/shared";
import { describe, expect, it } from "vitest";
import type { DeckExportAssets } from "../../../deck/deck-export.ts";
import {
  designPrintDocument,
  frameFileName,
  frameHtmlDocument,
  frameImageScale,
  frameSvg,
  zipEntryNames,
  type FrameCleaner,
} from "./design-export.ts";
import { designView } from "./index.ts";

const design = Design.parse({
  schemaVersion: 1,
  css: ".moss-frame{background:url(moss-file:file_0123456789abcdef)} h1{font-family:Fraunces}",
  start: "f_welcome",
  frames: [
    { id: "f_welcome", name: "Welcome", device: "phone", x: 0, y: 0, width: 375, height: 812, html: "<h1>Hi</h1>" },
    {
      id: "f_landing",
      name: "Landing page",
      device: "desktop",
      x: 0,
      y: 1000,
      width: 1440,
      height: 900,
      html: "<h1>Land</h1>",
    },
  ],
});

const assets: DeckExportAssets = {
  fontCss: '@font-face{font-family:"Fraunces"}',
  files: new Map([["file_0123456789abcdef", "data:image/png;base64,AAAA"]]),
};

const clean: FrameCleaner = (html) => `<div class="moss-slide moss-frame">${html}</div>`;

describe("design export", () => {
  it("prints one page per frame, each at the frame's own size, with the design css and its files inline", () => {
    const html = designPrintDocument(design, design.frames, assets, "Sign-up <flow>", clean);
    expect(html).toContain("<title>Sign-up &lt;flow&gt;</title>");
    expect(html).toContain("@page frame-0{size:375px 812px;margin:0}");
    expect(html).toContain(".polen-print-page-1{page:frame-1;width:1440px;height:900px}");
    expect(html).toContain(
      '<section class="polen-print-page polen-print-page-0"><div class="moss-slide moss-frame"><h1>Hi</h1></div></section>',
    );
    expect(html).toContain("url(data:image/png;base64,AAAA)");
    expect(html).toContain('@font-face{font-family:"Fraunces"}');
    expect(html).toContain("default-src 'none'");
    expect(html).not.toContain("moss-file:");
    expect(html).not.toContain("polen-file:");
  });

  it("writes one frame as a page of its own that runs no script and loads nothing", () => {
    const html = frameHtmlDocument(design, design.frames[1]!, assets, "Landing", clean);
    expect(html).toContain(
      ".polen-frame-page{position:relative;width:1440px;height:900px;overflow:hidden;margin:0 auto}",
    );
    expect(html).toContain(
      '<main class="polen-frame-page"><div class="moss-slide moss-frame"><h1>Land</h1></div></main>',
    );
    expect(html).toContain("content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:");
  });

  it("draws a frame as an SVG picture at its size, and doubles small frames", () => {
    const svg = frameSvg(design, design.frames[0]!, assets, clean);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="375" height="812">')).toBe(true);
    expect(svg).toContain("<h1>Hi</h1>");
    expect(frameImageScale({ width: 375, height: 812 })).toBe(2);
    expect(frameImageScale({ width: 1440, height: 6000 })).toBe(1);
  });

  it("names files after the design and the frame, in frame order inside the zip", () => {
    expect(frameFileName("Northwind Meals sign-up", design.frames[1]!, "png")).toBe(
      "northwind-meals-sign-up-landing-page.png",
    );
    expect(zipEntryNames(design.frames)).toEqual(["1-welcome.png", "2-landing-page.png"]);
    const many = Array.from({ length: 12 }, (_, index) => ({ name: `Screen ${index + 1}` }));
    expect(zipEntryNames(many)[0]).toBe("01-screen-1.png");
  });

  it("offers a PDF to print and a zip of PNG images from the top bar", () => {
    expect(designView.exporters.map((exporter) => [exporter.id, exporter.extension, exporter.delivery])).toEqual([
      ["pdf", "pdf", "print"],
      ["png", "zip", "download"],
    ]);
  });
});
