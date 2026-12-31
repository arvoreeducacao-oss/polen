import type { Design } from "@polen/shared";
import type { EditableExportContext } from "../kind-view.tsx";
import { designPrintHtml } from "./design-export.ts";

export default async function exportDesignPdf(content: Design, context: EditableExportContext): Promise<Blob> {
  return new Blob([await designPrintHtml(content, content.frames, { title: context.title })], { type: "text/html" });
}
