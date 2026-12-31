import { deckSpec, type HtmlDeck } from "@polen/shared";
import { pptxMediaType } from "../presentation/index.ts";
import { defineEditableKindView } from "../kind-view.tsx";

export const deckView = defineEditableKindView<HtmlDeck>({
  spec: deckSpec,
  editor: () => import("./editor.tsx"),
  presenter: () => import("./presenter.tsx"),
  exporters: [
    {
      id: "pdf",
      extension: "pdf",
      mediaType: "application/pdf",
      delivery: "print",
      labelKey: "deck.export.pdf",
      helpKey: "deck.export.pdfHelp",
      build: () => import("./export-pdf.ts"),
    },
    {
      id: "pptx",
      extension: "pptx",
      mediaType: pptxMediaType,
      labelKey: "deck.export.pptx",
      helpKey: "deck.export.pptxHelp",
      build: () => import("./export-pptx.ts"),
    },
  ],
});
