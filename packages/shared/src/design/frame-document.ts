import { htmlDeckSlideCss, htmlDeckStillCss } from "../deck/deck.ts";
import type { Design, DesignFrame } from "./design.ts";
import { fileUrlInTextPattern } from "../file-links.ts";

export type DesignFrameAssets = { fontCss: string; files: ReadonlyMap<string, string> };

export type DesignFrameDocument = { html: string; filesMissing: string[] };

const framePolicy =
  "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'; base-uri 'none'";

function withFiles(text: string, files: ReadonlyMap<string, string>): string {
  return text.replace(fileUrlInTextPattern, (_, id: string) => files.get(id) ?? "data:,");
}

function styleText(css: string): string {
  return css.replace(/<\/style/gi, "<\\/style");
}

export function designFrameDocument(
  design: Pick<Design, "css">,
  frame: Pick<DesignFrame, "html">,
  assets: DesignFrameAssets,
): DesignFrameDocument {
  const referenced = [design.css, frame.html].flatMap((text) =>
    [...text.matchAll(fileUrlInTextPattern)].map((match) => match[1] as string),
  );
  const filesMissing = [...new Set(referenced)].filter((id) => !assets.files.has(id));
  const css = [
    "html,body{margin:0;background:#fff}",
    assets.fontCss,
    htmlDeckSlideCss,
    `*,*::before,*::after{${htmlDeckStillCss}}`,
    withFiles(design.css, assets.files),
  ].join("\n");
  const html = [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${framePolicy}">`,
    `<style>${styleText(css)}</style>`,
    "</head>",
    `<body><div class="polen-slide polen-frame moss-slide moss-frame">${withFiles(frame.html, assets.files)}</div></body>`,
    "</html>",
  ].join("\n");
  return { html, filesMissing };
}
