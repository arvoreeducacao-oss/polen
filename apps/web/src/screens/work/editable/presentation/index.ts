import { presentationSpec, type Deck } from "@polen/shared";
import { defineEditableKindView } from "../kind-view.tsx";

export const pptxMediaType = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export const presentationView = defineEditableKindView<Deck>({
  spec: presentationSpec,
  editor: () => import("./editor.tsx"),
  presenter: () => import("./presenter.tsx"),
  exporters: [
    {
      id: "pptx",
      extension: "pptx",
      mediaType: pptxMediaType,
      labelKey: "slides.export.pptx",
      helpKey: "slides.export.pptxHelp",
      build: () => import("./export-pptx.ts"),
    },
    {
      id: "pdf",
      extension: "pdf",
      mediaType: "application/pdf",
      delivery: "print",
      labelKey: "slides.export.pdf",
      helpKey: "slides.export.pdfHelp",
      build: () => import("./export-pdf.ts"),
    },
    {
      id: "pdf-notes",
      extension: "pdf",
      mediaType: "application/pdf",
      delivery: "print",
      labelKey: "slides.export.pdfNotes",
      helpKey: "slides.export.pdfNotesHelp",
      build: () => import("./export-pdf-notes.ts"),
    },
  ],
});
