import { blankDeckSlide, serializeDeck } from "@polen/shared";
import { EditableImageError } from "../images.tsx";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../../../lib/i18n.tsx";
import { northwindDeck } from "../../../slides/test-deck.ts";
import { editableKindViewFor } from "../registry.ts";
import PresentationEditor from "./editor.tsx";
import { deckImageFrom, droppedImage, placeDeckImage, uploadProblemKey } from "./image-picker.tsx";
import { pptxMediaType, presentationView } from "./index.ts";
import { startIndexFor } from "./presenter.tsx";

const props = {
  artifactId: "art_deck1",
  version: 3,
  title: "Q3 sales kickoff",
  readOnly: false,
  theme: "light" as const,
  onChange: () => undefined,
  onAskPolen: () => undefined,
};

describe("presentation view", () => {
  it("is registered for the presentation kind with PowerPoint, PDF and a presenter", () => {
    expect(editableKindViewFor("presentation")).toBe(presentationView);
    expect(
      presentationView.exporters.map((exporter) => [
        exporter.id,
        exporter.extension,
        exporter.mediaType,
        exporter.delivery,
      ]),
    ).toEqual([
      ["pptx", "pptx", pptxMediaType, "download"],
      ["pdf", "pdf", "application/pdf", "print"],
      ["pdf-notes", "pdf", "application/pdf", "print"],
    ]);
    expect(presentationView.Presenter).not.toBeNull();
  });

  it("explains content that is not a deck instead of opening the editor", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <presentationView.Editor {...props} raw={JSON.stringify({ schemaVersion: 1, slides: [] })} />
      </I18nProvider>,
    );
    expect(html).toContain('role="alert"');
  });

  it("builds the PowerPoint file on the device from the stored content", async () => {
    const blob = await presentationView.exporters[0]!.run(serializeDeck(northwindDeck()), {
      artifactId: "art_kickoff",
      title: "Q3 sales kickoff",
      theme: "light",
    });
    expect(blob.type).toBe(pptxMediaType);
    expect(blob.size).toBeGreaterThan(20_000);
  });

  it("starts presenting on the slide the person was on", () => {
    const deck = northwindDeck();
    expect(startIndexFor(deck, deck.slides[3]!.id)).toBe(3);
    expect(startIndexFor(deck, "s_missing1")).toBe(0);
    expect(startIndexFor(deck, null)).toBe(0);
  });

  it("offers images from Files on an empty image slide, but not on an old version", () => {
    const deck = { ...northwindDeck(), slides: [blankDeckSlide("image_text", "s_image01")] };
    const render = (readOnly: boolean) =>
      renderToStaticMarkup(
        <I18nProvider locale="en">
          <PresentationEditor {...props} readOnly={readOnly} content={deck} />
        </I18nProvider>,
      );
    expect(render(false)).toContain("Choose an image from Files");
    expect(render(true)).not.toContain("Choose an image from Files");
  });

  it("puts a picked image on the slide by its file id, as decoration until someone describes it", () => {
    expect(deckImageFrom({ fileId: "file_0123456789abcdef", name: "storefront.png" })).toEqual({
      fileId: "file_0123456789abcdef",
      alt: "",
      fit: "cover",
    });
  });

  it("puts a pasted or dropped image on the selected slide only when its layout shows one", () => {
    const deck = {
      ...northwindDeck(),
      slides: [blankDeckSlide("title", "s_title001"), blankDeckSlide("image_text", "s_image001")],
    };
    const image = deckImageFrom({ fileId: "file_0123456789abcdef", name: "storefront.png" });
    expect(placeDeckImage(deck, "s_image001", image)?.slides[1]?.image).toEqual(image);
    expect(placeDeckImage(deck, "s_image001", image)?.slides[0]).toEqual(deck.slides[0]);
    expect(placeDeckImage(deck, "s_title001", image)).toBeNull();
    expect(placeDeckImage(deck, null, image)).toBeNull();
  });

  it("takes the first image from what was pasted or dropped and names the upload problem", () => {
    const note = new File(["hi"], "notes.txt", { type: "text/plain" });
    const photo = new File([new Uint8Array([137, 80])], "store.png", { type: "image/png" });
    const list = (...files: File[]) => files as unknown as FileList;
    expect(droppedImage(list(note, photo))).toBe(photo);
    expect(droppedImage(list(note))).toBeNull();
    expect(droppedImage(null)).toBeNull();
    expect(uploadProblemKey(new EditableImageError("type"))).toBe("work.editable.images.wrongType");
    expect(uploadProblemKey(new EditableImageError("size"))).toBe("work.editable.images.tooLarge");
    expect(uploadProblemKey(new Error("offline"))).toBe("work.editable.images.failed");
  });
});
