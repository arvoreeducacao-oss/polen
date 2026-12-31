import figtreeFont from "@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2?url&inline";
import type { Deck } from "@polen/shared";
import type { Locale } from "@polen/shared/i18n";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "../../lib/i18n.tsx";
import { slideHeight, slideWidth } from "./blueprint.ts";
import { fileIdFromSource, loadPolenImage, type LoadDeckImage } from "./images.ts";
import { SlideCanvas } from "./slide-canvas.tsx";
import "./export-pdf.css";
import exportCss from "./export-pdf.css?inline";
import slidesCss from "./slides.css?inline";

export const notesHeight = 260;

export function DeckPrintPages({ deck, withNotes }: { deck: Deck; withNotes: boolean }) {
  return (
    <>
      {deck.slides.map((slide, index) => (
        <section key={slide.id} className={`deck-print-page${withNotes ? " with-notes" : ""}`}>
          <SlideCanvas deck={deck} index={index} />
          {withNotes ? (
            <div className="deck-print-notes">
              {slide.notes
                .split(/\r?\n/)
                .filter((line) => line.trim())
                .map((line, at) => (
                  <p key={at}>{line}</p>
                ))}
            </div>
          ) : null}
        </section>
      ))}
    </>
  );
}

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export function printDocument(options: {
  title: string;
  pages: string;
  withNotes: boolean;
  css: string;
  font: string;
}): string {
  const height = slideHeight + (options.withNotes ? notesHeight : 0);
  const style = [
    `@font-face{font-family:"Figtree Variable";font-style:normal;font-weight:300 900;font-display:swap;src:url(${options.font}) format("woff2")}`,
    ':root{--font:"Figtree Variable",Arial,sans-serif}',
    `@page{size:${slideWidth}px ${height}px;margin:0}`,
    "html,body{margin:0;background:#fff}",
    options.css,
  ].join("\n");
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">`,
    `<title>${escapeHtml(options.title)}</title>`,
    `<style>${style}</style>`,
    "</head>",
    `<body>${options.pages}</body>`,
    "</html>",
  ].join("\n");
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

async function imagesSettled(root: HTMLElement): Promise<void> {
  const pending = [...root.querySelectorAll("img")].filter((image) => !image.complete);
  await Promise.all(
    pending.map(
      (image) =>
        new Promise<void>((resolve) => {
          image.addEventListener("load", () => resolve(), { once: true });
          image.addEventListener("error", () => resolve(), { once: true });
        }),
    ),
  );
}

async function inlineImages(root: HTMLElement, loadImage: LoadDeckImage): Promise<void> {
  await Promise.all(
    [...root.querySelectorAll("img")].map(async (image) => {
      const fileId = fileIdFromSource(image.getAttribute("src") ?? "");
      const data = fileId ? await loadImage(fileId) : null;
      if (data) image.setAttribute("src", data);
      else image.remove();
    }),
  );
}

export async function deckPrintHtml(
  deck: Deck,
  options: { title: string; locale: Locale; withNotes: boolean; loadImage?: LoadDeckImage },
): Promise<string> {
  const container = document.createElement("div");
  container.className = "deck-print";
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    flushSync(() =>
      root.render(
        <I18nProvider locale={options.locale}>
          <DeckPrintPages deck={deck} withNotes={options.withNotes} />
        </I18nProvider>,
      ),
    );
    await document.fonts.ready;
    await imagesSettled(container);
    await nextFrame();
    await nextFrame();
    const pages = container.cloneNode(true) as HTMLElement;
    await inlineImages(pages, options.loadImage ?? loadPolenImage);
    return printDocument({
      title: options.title,
      pages: pages.innerHTML,
      withNotes: options.withNotes,
      css: `${slidesCss}\n${exportCss}`,
      font: figtreeFont,
    });
  } finally {
    root.unmount();
    container.remove();
  }
}
