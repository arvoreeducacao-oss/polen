import type { DeckTransition, HtmlDeck, HtmlDeckTransition } from "@polen/shared";
import type { LoadDeckImage } from "../slides/images.ts";
import { pptxMimeType } from "../slides/pptx-writer.ts";
import { withSlideTransition } from "../slides/transitions.ts";
import { slideImages, type LoadFontFile } from "./deck-export.ts";

export function pptxTransition(transition: HtmlDeckTransition): DeckTransition {
  return transition === "zoom" ? "fade" : transition;
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return `data:${blob.type || "application/octet-stream"};base64,${btoa(binary)}`;
}

async function withTransitions(bytes: Uint8Array, deck: HtmlDeck): Promise<Uint8Array> {
  if (deck.slides.every((slide) => slide.transition === "none")) return bytes;
  const { strFromU8, strToU8, unzipSync, zipSync } = await import("fflate");
  const files = unzipSync(bytes);
  deck.slides.forEach((slide, index) => {
    const name = `ppt/slides/slide${index + 1}.xml`;
    const xml = files[name];
    if (xml) files[name] = strToU8(withSlideTransition(strFromU8(xml), pptxTransition(slide.transition)));
  });
  return zipSync(files);
}

export async function writeImagePptx(
  deck: HtmlDeck,
  images: readonly Blob[],
  options: { title: string },
): Promise<Uint8Array> {
  const { default: PptxGenJSClass } = await import("pptxgenjs");
  const pptx = new PptxGenJSClass();
  pptx.layout = "LAYOUT_WIDE";
  pptx.title = options.title;
  for (const [index, slide] of deck.slides.entries()) {
    const page = pptx.addSlide();
    const image = images[index];
    if (image) page.addImage({ data: await blobToDataUrl(image), x: 0, y: 0, w: "100%", h: "100%" });
    if (slide.notes.trim()) page.addNotes(slide.notes);
  }
  const output = await pptx.write({ outputType: "uint8array" });
  if (!(output instanceof Uint8Array)) throw new Error("pptx_output");
  return withTransitions(output, deck);
}

export async function htmlDeckToPptx(
  deck: HtmlDeck,
  options: { title: string; loadImage?: LoadDeckImage; loadFont?: LoadFontFile },
): Promise<Blob> {
  const images = await slideImages(deck, options);
  const bytes = await writeImagePptx(deck, images, { title: options.title });
  return new Blob([bytes as BlobPart], { type: pptxMimeType });
}
