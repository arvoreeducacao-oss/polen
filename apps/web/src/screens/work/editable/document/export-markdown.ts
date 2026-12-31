import { documentToMarkdown, type DocumentContent } from "@polen/shared";
import type { EditableExportContext } from "../kind-view.tsx";
import { loadExportImages } from "./export-images.ts";

export default async function exportMarkdown(content: DocumentContent, context: EditableExportContext): Promise<Blob> {
  const images = await loadExportImages(content, context.imageSource);
  const markdown = documentToMarkdown(content, { imageSource: (fileId) => images.get(fileId)?.dataUrl ?? null });
  return new Blob([markdown], { type: "text/markdown;charset=utf-8" });
}
