import type { HtmlDeck } from "@polen/shared";
import { htmlDeckToPptx } from "../../../deck/deck-pptx.ts";
import type { EditableExportContext } from "../kind-view.tsx";

export default function exportDeckPptx(content: HtmlDeck, context: EditableExportContext): Promise<Blob> {
  return htmlDeckToPptx(content, { title: context.title });
}
