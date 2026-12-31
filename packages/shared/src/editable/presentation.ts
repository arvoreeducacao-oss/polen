import type { EditableKindSpec } from "../editable.ts";
import { Deck, blankDeck } from "../presentation/deck.ts";
import { deckToSearchText } from "../presentation/view.ts";

export const presentationSpec: EditableKindSpec<Deck> = {
  kind: "presentation",
  content: Deck,
  empty: () => blankDeck(),
  searchText: deckToSearchText,
  changes: { unit: "slide", entries: (deck) => deck.slides.map((slide) => [slide.id, JSON.stringify(slide)] as const) },
  files: {
    ids: (deck) =>
      deck.slides.flatMap((slide) => [
        ...(slide.image ? [slide.image.fileId] : []),
        ...slide.elements.flatMap((element) => (element.image ? [element.image.fileId] : [])),
      ]),
    rename: (deck, renamed) => {
      const swap = <Image extends { fileId: string }>(image: Image): Image => ({
        ...image,
        fileId: renamed.get(image.fileId) ?? image.fileId,
      });
      return {
        ...deck,
        slides: deck.slides.map((slide) => ({
          ...slide,
          ...(slide.image ? { image: swap(slide.image) } : {}),
          elements: slide.elements.map((element) =>
            element.image ? { ...element, image: swap(element.image) } : element,
          ),
        })),
      };
    },
  },
};
