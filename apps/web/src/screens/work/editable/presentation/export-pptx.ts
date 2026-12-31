import type { Deck } from "@polen/shared";
import { exportDeckToPptx } from "../../../slides/pptx-writer.ts";
import type { EditableExportContext } from "../kind-view.tsx";

export default function exportPresentation(content: Deck, context: EditableExportContext): Promise<Blob> {
  return exportDeckToPptx(content, { title: context.title });
}
