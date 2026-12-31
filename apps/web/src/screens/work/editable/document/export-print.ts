import { documentToMarkdown, type DocumentContent } from "@polen/shared";
import { markdownDocument } from "../../artifacts/export.ts";
import type { EditableExportContext } from "../kind-view.tsx";
import { loadExportImages } from "./export-images.ts";

const printStyle =
  "<style>@page{margin:18mm 16mm}@media print{:root{color-scheme:light}body{background:#fff;color:#000}main{max-width:none;padding:0}a{color:#000}pre,th,td{border-color:#ccc}img{break-inside:avoid}}img{max-width:100%;height:auto}</style>";

export default async function exportPrint(content: DocumentContent, context: EditableExportContext): Promise<Blob> {
  const images = await loadExportImages(content, context.imageSource);
  const markdown = documentToMarkdown(content, { imageSource: (fileId) => images.get(fileId)?.dataUrl ?? null });
  const page = await markdownDocument(context.title, markdown);
  return new Blob([page.replace("</head>", `${printStyle}</head>`)], { type: "text/html;charset=utf-8" });
}
