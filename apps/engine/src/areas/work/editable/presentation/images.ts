import type { Deck, DeckImage, DeckImageInput } from "@polen/shared";
import type { z } from "zod";

type ImageReference = z.output<typeof DeckImageInput>;

export type ImageResolution<Value> = { ok: true; value: Value } | { ok: false; message: string };

export function deckFileIds(deck: Deck): Set<string> {
  const ids = new Set<string>();
  for (const slide of deck.slides) {
    if (slide.image) ids.add(slide.image.fileId);
    for (const element of slide.elements) if (element.image) ids.add(element.image.fileId);
  }
  return ids;
}

export async function resolveImage(
  image: ImageReference,
  imageFile: (artifactId: string) => Promise<string | null>,
  kept: Set<string>,
): Promise<ImageResolution<DeckImage>> {
  if (image.artifactId !== undefined) {
    const fileId = await imageFile(image.artifactId);
    if (!fileId) return { ok: false, message: `${image.artifactId} is not an image from this conversation.` };
    return { ok: true, value: { fileId, alt: image.alt, fit: image.fit } };
  }
  if (image.fileId !== undefined && kept.has(image.fileId)) {
    return { ok: true, value: { fileId: image.fileId, alt: image.alt, fit: image.fit } };
  }
  return {
    ok: false,
    message: `${image.fileId ?? "The image"} is not in this presentation. For a new image, send artifactId with the id of an image artifact from this conversation.`,
  };
}

export async function resolveSlideImages<Slide extends { image?: ImageReference }>(
  slides: Slide[],
  imageFile: (artifactId: string) => Promise<string | null>,
  kept: Set<string>,
  where: (index: number) => string,
): Promise<ImageResolution<(Omit<Slide, "image"> & { image?: DeckImage })[]>> {
  const resolved: (Omit<Slide, "image"> & { image?: DeckImage })[] = [];
  for (const [index, slide] of slides.entries()) {
    const { image, ...rest } = slide;
    if (!image) {
      resolved.push(rest);
      continue;
    }
    const outcome = await resolveImage(image, imageFile, kept);
    if (!outcome.ok) return { ok: false, message: `${where(index)}: ${outcome.message}` };
    resolved.push({ ...rest, image: outcome.value });
  }
  return { ok: true, value: resolved };
}
