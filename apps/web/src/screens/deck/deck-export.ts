import {
  builtInFontsBesides,
  type CompanyFont,
  fileUrlInTextPattern,
  type HtmlDeck,
  htmlDeckBlockedElements,
  htmlDeckFileIds,
  type HtmlDeckFont,
  htmlDeckFontsUsed,
  htmlDeckHeight,
  htmlDeckSlideCss,
  htmlDeckStillCss,
  htmlDeckText,
  htmlDeckWidth,
} from "@polen/shared";
import { loadPolenImage, type LoadDeckImage } from "../slides/images.ts";
import { companyFontFiles, companyFonts, companyFontsUsed, deckFontFiles } from "./deck-fonts.ts";

export type LoadFontFile = (url: string) => Promise<string | null>;

export type DeckExportAssets = { fontCss: string; files: ReadonlyMap<string, string> };

export const slideImageQuality = 0.92;

const pagePolicy =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'; base-uri 'none'";

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("read_failed"));
    reader.readAsDataURL(blob);
  });
}

export const loadFontFile: LoadFontFile = async (url) => {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    return await blobToDataUrl(new Blob([await response.arrayBuffer()], { type: "font/woff2" }));
  } catch {
    return null;
  }
};

export async function deckFontCss(
  families: readonly HtmlDeckFont[],
  loadFont: LoadFontFile,
  company: readonly CompanyFont[] = [],
): Promise<string> {
  const files = [
    ...families.flatMap((family) =>
      deckFontFiles[family].map((file) => ({ family: family as string, ...file, format: ' format("woff2")' })),
    ),
    ...companyFontFiles(company).map((file) => ({ ...file, format: "" })),
  ];
  const rules = await Promise.all(
    files.map(async (file) => {
      const data = await loadFont(file.url);
      return data
        ? `@font-face{font-family:${JSON.stringify(file.family)};font-style:${file.style};font-weight:${file.weight};src:url(${data})${file.format}}`
        : "";
    }),
  );
  return rules.filter(Boolean).join("\n");
}

export async function deckExportAssets(
  deck: HtmlDeck,
  options: { loadImage?: LoadDeckImage; loadFont?: LoadFontFile; companyFonts?: readonly CompanyFont[] } = {},
): Promise<DeckExportAssets> {
  const loadImage = options.loadImage ?? loadPolenImage;
  const ids = htmlDeckFileIds(deck);
  const company = companyFontsUsed(htmlDeckText(deck), options.companyFonts ?? (await companyFonts()));
  const [images, fontCss] = await Promise.all([
    Promise.all(ids.map(async (id) => [id, await loadImage(id)] as const)),
    deckFontCss(builtInFontsBesides(htmlDeckFontsUsed(deck), company), options.loadFont ?? loadFontFile, company),
  ]);
  const files = new Map<string, string>();
  for (const [id, data] of images) if (data) files.set(id, data);
  return { fontCss, files };
}

export function withFileData(text: string, files: ReadonlyMap<string, string>): string {
  return text.replace(fileUrlInTextPattern, (_, id: string) => files.get(id) ?? "data:,");
}

export function cleanSlide(html: string, files: ReadonlyMap<string, string>): HTMLElement {
  const document = new DOMParser().parseFromString(
    `<!doctype html><html><body><div class="polen-slide moss-slide">${withFileData(html, files)}</div></body></html>`,
    "text/html",
  );
  const slide = document.body.firstElementChild as HTMLElement;
  for (const node of slide.querySelectorAll(htmlDeckBlockedElements)) node.remove();
  for (const node of slide.querySelectorAll("*")) {
    for (const attribute of Array.from(node.attributes)) {
      if (/^on/i.test(attribute.name)) node.removeAttribute(attribute.name);
    }
  }
  for (const node of slide.querySelectorAll("[data-step]")) {
    node.setAttribute("data-polen-step", "past");
    node.setAttribute("data-moss-step", "past");
  }
  return slide;
}

export function deckExportCss(deck: HtmlDeck, assets: DeckExportAssets): string {
  return [
    assets.fontCss,
    htmlDeckSlideCss,
    `*,*::before,*::after{${htmlDeckStillCss}}`,
    withFileData(deck.css, assets.files),
  ].join("\n");
}

function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function styleText(css: string): string {
  return css.replace(/<\/style/gi, "<\\/style");
}

export function deckPrintDocument(deck: HtmlDeck, assets: DeckExportAssets, title: string): string {
  const pages = deck.slides
    .map((slide) => `<section class="polen-print-page">${cleanSlide(slide.html, assets.files).outerHTML}</section>`)
    .join("\n");
  const pageCss = [
    `@page{size:${htmlDeckWidth}px ${htmlDeckHeight}px;margin:0}`,
    "html,body{margin:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}",
    `.polen-print-page{position:relative;width:${htmlDeckWidth}px;height:${htmlDeckHeight}px;overflow:hidden;break-after:page;page-break-after:always}`,
    ".polen-print-page:last-child{break-after:auto;page-break-after:auto}",
  ].join("\n");
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${pagePolicy}">`,
    `<title>${escapeText(title)}</title>`,
    `<style>${styleText(`${pageCss}\n${deckExportCss(deck, assets)}`)}</style>`,
    "</head>",
    `<body>${pages}</body>`,
    "</html>",
  ].join("\n");
}

export async function htmlDeckPrintHtml(
  deck: HtmlDeck,
  options: { title: string; loadImage?: LoadDeckImage; loadFont?: LoadFontFile },
): Promise<string> {
  return deckPrintDocument(deck, await deckExportAssets(deck, options), options.title);
}

export function slideSvg(deck: HtmlDeck, index: number, assets: DeckExportAssets): string {
  const slide = deck.slides[index];
  const element = cleanSlide(slide?.html ?? "", assets.files);
  const style = element.ownerDocument.createElement("style");
  style.textContent = deckExportCss(deck, assets);
  const root = element.ownerDocument.createElement("div");
  root.setAttribute("style", `position:relative;width:${htmlDeckWidth}px;height:${htmlDeckHeight}px;overflow:hidden`);
  root.append(style, element);
  const body = new XMLSerializer().serializeToString(root);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${htmlDeckWidth}" height="${htmlDeckHeight}"><foreignObject x="0" y="0" width="100%" height="100%">${body}</foreignObject></svg>`;
}

async function drawSvg(svg: string): Promise<Blob> {
  const image = new Image(htmlDeckWidth, htmlDeckHeight);
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = htmlDeckWidth;
  canvas.height = htmlDeckHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas_unavailable");
  context.drawImage(image, 0, 0, htmlDeckWidth, htmlDeckHeight);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("slide_image_failed"))),
      "image/jpeg",
      slideImageQuality,
    ),
  );
}

export async function slideImages(
  deck: HtmlDeck,
  options: { loadImage?: LoadDeckImage; loadFont?: LoadFontFile } = {},
): Promise<Blob[]> {
  const assets = await deckExportAssets(deck, options);
  const images: Blob[] = [];
  for (const index of deck.slides.keys()) images.push(await drawSvg(slideSvg(deck, index, assets)));
  return images;
}
