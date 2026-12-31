import type { Deck } from "@polen/shared";
import type { EditableExportContext } from "../kind-view.tsx";
import { presentationPrint } from "./export-pdf.ts";

export default function exportPresentationPdfWithNotes(content: Deck, context: EditableExportContext): Promise<Blob> {
  return presentationPrint(content, context, true);
}
