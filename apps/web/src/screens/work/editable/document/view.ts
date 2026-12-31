import { documentSpec, documentToMarkdown } from "@polen/shared";
import { defineEditableKindView } from "../kind-view.tsx";
import { changedDocumentBlocks } from "./changed-blocks.ts";

export const documentView = defineEditableKindView({
  spec: documentSpec,
  editor: () => import("./document-editor.tsx"),
  diffText: (content) => documentToMarkdown(content),
  changedTargets: changedDocumentBlocks,
  exporters: [
    {
      id: "docx",
      extension: "docx",
      mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      labelKey: "work.document.export.docx",
      helpKey: "work.document.export.docxHelp",
      build: () => import("./export-docx.ts"),
    },
    {
      id: "pdf",
      extension: "pdf",
      mediaType: "text/html",
      delivery: "print",
      labelKey: "work.document.export.pdf",
      helpKey: "work.document.export.pdfHelp",
      build: () => import("./export-print.ts"),
    },
    {
      id: "markdown",
      extension: "md",
      mediaType: "text/markdown",
      labelKey: "work.document.export.markdown",
      helpKey: "work.document.export.markdownHelp",
      build: () => import("./export-markdown.ts"),
    },
  ],
});
