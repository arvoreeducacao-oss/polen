import { readFileSync } from "node:fs";
import { brandImages } from "@polen/shared/brand";
import { brandImageFolder } from "@polen/shared/brand-files";
import type { InlineImage } from "./message.ts";
import { mailSealCid } from "./templates.ts";

let seal: InlineImage | null = null;

function sealImage(): InlineImage {
  if (seal) return seal;
  const image = brandImages.find((candidate) => candidate.look === "seal" && candidate.size === 192);
  if (!image) throw new Error("No seal image for e-mails");
  seal = {
    cid: mailSealCid,
    type: "image/png",
    filename: "polen.png",
    content: readFileSync(new URL(image.file, brandImageFolder)),
  };
  return seal;
}

export function inlineImagesFor(html: string): InlineImage[] {
  return html.includes(`cid:${mailSealCid}`) ? [sealImage()] : [];
}
