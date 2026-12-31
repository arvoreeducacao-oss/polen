import { artifactFileName, type Design, type DesignFrame } from "@polen/shared";
import { zipSync } from "fflate";
import {
  cleanSlide,
  deckExportAssets,
  deckExportCss,
  type DeckExportAssets,
  type LoadFontFile,
} from "../../../deck/deck-export.ts";
import type { LoadDeckImage } from "../../../slides/images.ts";
import { designDeck } from "./frames.ts";

export type FrameCleaner = (html: string, files: ReadonlyMap<string, string>) => string;

export type DesignExportOptions = { loadImage?: LoadDeckImage; loadFont?: LoadFontFile; clean?: FrameCleaner };

const pagePolicy =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'; base-uri 'none'";

const maxCanvasSide = 8192;

export const browserFrameCleaner: FrameCleaner = (html, files) => {
  const element = cleanSlide(html, files);
  element.classList.add("polen-frame", "moss-frame");
  return element.outerHTML;
};

function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function styleText(css: string): string {
  return css.replace(/<\/style/gi, "<\\/style");
}

export function designExportAssets(design: Design, options: DesignExportOptions = {}): Promise<DeckExportAssets> {
  return deckExportAssets(designDeck(design), options);
}

export function designExportCss(design: Design, assets: DeckExportAssets): string {
  return deckExportCss(designDeck(design), assets);
}

function documentShell(title: string, css: string, body: string): string {
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${pagePolicy}">`,
    `<title>${escapeText(title)}</title>`,
    `<style>${styleText(css)}</style>`,
    "</head>",
    `<body>${body}</body>`,
    "</html>",
  ].join("\n");
}

export function designPrintDocument(
  design: Design,
  frames: readonly DesignFrame[],
  assets: DeckExportAssets,
  title: string,
  clean: FrameCleaner = browserFrameCleaner,
): string {
  const pages = frames
    .map(
      (frame, index) =>
        `<section class="polen-print-page polen-print-page-${index}">${clean(frame.html, assets.files)}</section>`,
    )
    .join("\n");
  const pageCss = [
    "html,body{margin:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}",
    ".polen-print-page{position:relative;overflow:hidden;break-after:page;page-break-after:always}",
    ".polen-print-page:last-child{break-after:auto;page-break-after:auto}",
    ...frames.map(
      (frame, index) =>
        `@page frame-${index}{size:${frame.width}px ${frame.height}px;margin:0}.polen-print-page-${index}{page:frame-${index};width:${frame.width}px;height:${frame.height}px}`,
    ),
  ].join("\n");
  return documentShell(title, `${pageCss}\n${designExportCss(design, assets)}`, pages);
}

export function frameHtmlDocument(
  design: Design,
  frame: DesignFrame,
  assets: DeckExportAssets,
  title: string,
  clean: FrameCleaner = browserFrameCleaner,
): string {
  const pageCss = [
    "html,body{margin:0;background:#fff}",
    `.polen-frame-page{position:relative;width:${frame.width}px;height:${frame.height}px;overflow:hidden;margin:0 auto}`,
  ].join("\n");
  return documentShell(
    title,
    `${pageCss}\n${designExportCss(design, assets)}`,
    `<main class="polen-frame-page">${clean(frame.html, assets.files)}</main>`,
  );
}

export function frameSvg(
  design: Design,
  frame: DesignFrame,
  assets: DeckExportAssets,
  clean: FrameCleaner = browserFrameCleaner,
): string {
  const css = styleText(designExportCss(design, assets));
  const body = `<div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:${frame.width}px;height:${frame.height}px;overflow:hidden"><style>${css}</style>${clean(frame.html, assets.files)}</div>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${frame.width}" height="${frame.height}"><foreignObject x="0" y="0" width="100%" height="100%">${body}</foreignObject></svg>`;
}

export function frameImageScale(frame: Pick<DesignFrame, "width" | "height">): number {
  return Math.max(frame.width, frame.height) * 2 <= maxCanvasSide ? 2 : 1;
}

function xhtml(svg: string): string {
  const document = new DOMParser().parseFromString(svg, "text/html");
  const root = document.querySelector("svg");
  return root ? new XMLSerializer().serializeToString(root) : svg;
}

export type FrameImageOptions = { width?: number; type?: "image/png" | "image/webp"; quality?: number };

export async function frameImage(
  design: Design,
  frame: DesignFrame,
  assets: DeckExportAssets,
  options: FrameImageOptions = {},
): Promise<Blob> {
  const scale = options.width ? options.width / frame.width : frameImageScale(frame);
  const image = new Image(frame.width, frame.height);
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xhtml(frameSvg(design, frame, assets)))}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(frame.width * scale);
  canvas.height = Math.round(frame.height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas_unavailable");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("frame_image_failed"))),
      options.type ?? "image/png",
      options.quality,
    ),
  );
}

export function frameFileName(title: string, frame: Pick<DesignFrame, "name">, extension: string): string {
  const design = artifactFileName(title, "design", null).replace(/\.json$/, "");
  const name = artifactFileName(frame.name, "design", null).replace(/\.json$/, "");
  return `${design}-${name}.${extension}`;
}

export function zipEntryNames(frames: readonly Pick<DesignFrame, "name">[]): string[] {
  const width = String(frames.length).length;
  return frames.map(
    (frame, index) =>
      `${String(index + 1).padStart(width, "0")}-${artifactFileName(frame.name, "design", null).replace(/\.json$/, "")}.png`,
  );
}

export async function designPngZip(design: Design, options: DesignExportOptions = {}): Promise<Blob> {
  const assets = await designExportAssets(design, options);
  const names = zipEntryNames(design.frames);
  const entries: Record<string, Uint8Array> = {};
  for (const [index, frame] of design.frames.entries()) {
    const blob = await frameImage(design, frame, assets);
    entries[names[index] as string] = new Uint8Array(await blob.arrayBuffer());
  }
  const zipped = zipSync(entries, { level: 0 });
  return new Blob([zipped.buffer as ArrayBuffer], { type: "application/zip" });
}

export async function designPrintHtml(
  design: Design,
  frames: readonly DesignFrame[],
  options: DesignExportOptions & { title: string },
): Promise<string> {
  return designPrintDocument(design, frames, await designExportAssets(design, options), options.title, options.clean);
}

export async function designFrameHtml(
  design: Design,
  frame: DesignFrame,
  options: DesignExportOptions & { title: string },
): Promise<string> {
  return frameHtmlDocument(design, frame, await designExportAssets(design, options), options.title, options.clean);
}
