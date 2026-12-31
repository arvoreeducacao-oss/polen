import { polenFileIdPattern } from "../file-links.ts";
import { describe, expect, it } from "vitest";

import { DeckImage, blankDeckSlide, deckFileIdPattern, type Deck } from "../presentation/deck.ts";
import { presentationSpec } from "./presentation.ts";

const storefront = "file_0123456789abcdef";

function deckWithImage(): Deck {
  return {
    ...presentationSpec.empty(),
    slides: [
      blankDeckSlide("title", "s_title001"),
      { ...blankDeckSlide("image_text", "s_image001"), image: { fileId: storefront, alt: "The store", fit: "cover" } },
    ],
  };
}

describe("presentation spec", () => {
  it("takes only file ids in the format Pólen stores", () => {
    expect(deckFileIdPattern.source).toBe(polenFileIdPattern.source);
    expect(DeckImage.safeParse({ fileId: storefront }).success).toBe(true);
    for (const fileId of ["file_abc123", "file_../etc/passwd0", "https://tracker.example/pixel.png"]) {
      expect(DeckImage.safeParse({ fileId }).success).toBe(false);
    }
  });

  it("lists the images of a deck and renames them", () => {
    const files = presentationSpec.files!;
    const deck = deckWithImage();
    expect(files.ids(deck)).toEqual([storefront]);
    const renamed = files.rename(deck, new Map([[storefront, "file_fedcba9876543210"]]));
    expect(files.ids(renamed)).toEqual(["file_fedcba9876543210"]);
    expect(renamed.slides[1]?.image?.alt).toBe("The store");
    expect(renamed.slides[0]).toEqual(deck.slides[0]);
    expect(files.ids(files.rename(deck, new Map()))).toEqual([storefront]);
  });
});
