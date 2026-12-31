import { boardKindSpec, type BoardScene } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { defineEditableKindView, type EditableExporter } from "../kind-view.tsx";
import type { BoardExportFormat } from "../../board/board-export.ts";
import type { BoardSceneData } from "../../board/scene-data.ts";

function exporter(
  format: BoardExportFormat,
  mediaType: string,
  labelKey: MessageKey,
  helpKey: MessageKey,
): EditableExporter<BoardScene> {
  return {
    id: format,
    extension: format,
    mediaType,
    labelKey,
    helpKey,
    build: () =>
      import("../../board/board-export.ts").then(({ renderBoard }) => ({
        default: (content: BoardScene, context: { theme: "light" | "dark" }) =>
          renderBoard(content as unknown as BoardSceneData, format, { dark: context.theme === "dark" }),
      })),
  };
}

export const boardKindView = defineEditableKindView<BoardScene>({
  spec: boardKindSpec,
  editor: () => import("./editor.tsx"),
  exporters: [
    exporter("png", "image/png", "board.export.png", "board.export.pngHelp"),
    exporter("svg", "image/svg+xml", "board.export.svg", "board.export.svgHelp"),
    exporter("pdf", "application/pdf", "board.export.pdf", "board.export.pdfHelp"),
    exporter("excalidraw", "application/vnd.excalidraw+json", "board.export.excalidraw", "board.export.excalidrawHelp"),
  ],
});
