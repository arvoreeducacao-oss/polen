import type { HtmlDeck } from "@polen/shared";
import { htmlDeckPrintHtml } from "../../../deck/deck-export.ts";
import type { EditableExportContext } from "../kind-view.tsx";

export default async function exportDeckPdf(content: HtmlDeck, context: EditableExportContext): Promise<Blob> {
  return new Blob([await htmlDeckPrintHtml(content, { title: context.title })], { type: "text/html" });
}
