import type { HtmlDeck } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { deckAssetsFor, sameDeckAssets, type DeckFrameAssets } from "./deck-frame.tsx";

const cover = "file_aaaaaaaaaaaaaaaa";
const photo = "file_bbbbbbbbbbbbbbbb";
const deck = { css: "", slides: [{ html: `<img src="moss-file:${cover}">` }] } as unknown as HtmlDeck;
const coverImage = new Blob(["cover"]);
const assets = (images: DeckFrameAssets["images"]): DeckFrameAssets => ({ images, fonts: [] });

describe("the assets of one frame", () => {
  it("hold only the images the frame shows", () => {
    expect(deckAssetsFor(deck, assets({ [cover]: coverImage, [photo]: new Blob(["photo"]) })).images).toEqual({
      [cover]: coverImage,
    });
  });

  it("stay the same when an image of another frame changes, so the frame is not drawn again", () => {
    const before = deckAssetsFor(deck, assets({ [cover]: coverImage, [photo]: new Blob(["old"]) }));
    const after = deckAssetsFor(deck, assets({ [cover]: coverImage, [photo]: new Blob(["new"]) }));
    expect(sameDeckAssets(before, after)).toBe(true);
    const replaced = deckAssetsFor(deck, assets({ [cover]: new Blob(["cover"]) }));
    expect(sameDeckAssets(before, replaced)).toBe(false);
  });

  it("change when a font arrives", () => {
    const font = { family: "Figtree", weight: "400", style: "normal", data: new ArrayBuffer(8) };
    const withFont = { images: {}, fonts: [font] } as DeckFrameAssets;
    expect(sameDeckAssets({ images: {}, fonts: [] }, withFont)).toBe(false);
    expect(sameDeckAssets(withFont, { images: {}, fonts: [{ ...font }] } as DeckFrameAssets)).toBe(true);
  });
});
