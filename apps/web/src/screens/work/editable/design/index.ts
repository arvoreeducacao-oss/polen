import { designSpec, type Design } from "@polen/shared";
import { defineEditableKindView } from "../kind-view.tsx";

export const designView = defineEditableKindView<Design>({
  spec: designSpec,
  editor: () => import("./editor.tsx"),
  exporters: [
    {
      id: "pdf",
      extension: "pdf",
      mediaType: "application/pdf",
      delivery: "print",
      labelKey: "design.export.pdf",
      helpKey: "design.export.pdfHelp",
      build: () => import("./export-pdf.ts"),
    },
    {
      id: "png",
      extension: "zip",
      mediaType: "application/zip",
      labelKey: "design.export.png",
      helpKey: "design.export.pngHelp",
      build: () => import("./export-png.ts"),
    },
  ],
});
