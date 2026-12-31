import type { Deck } from "@polen/shared";
import { browserLocale } from "../../../../lib/i18n.tsx";
import { deckPrintHtml } from "../../../slides/export-pdf.tsx";
import type { EditableExportContext } from "../kind-view.tsx";

export async function presentationPrint(content: Deck, context: EditableExportContext, withNotes: boolean) {
  const html = await deckPrintHtml(content, { title: context.title, locale: browserLocale(), withNotes });
  return new Blob([html], { type: "text/html" });
}

export default function exportPresentationPdf(content: Deck, context: EditableExportContext): Promise<Blob> {
  return presentationPrint(content, context, false);
}
