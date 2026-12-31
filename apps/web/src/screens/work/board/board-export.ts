import type { NonDeletedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFiles } from "@excalidraw/excalidraw/types";
import { editableImageUrl } from "../editable/images.tsx";
import { resolvedImages } from "./board-images.ts";
import type { BoardSceneData } from "./scene-data.ts";
import { pdfFromJpeg } from "./pdf.ts";

export const boardExportFormats = ["png", "svg", "pdf", "excalidraw"] as const;
export type BoardExportFormat = (typeof boardExportFormats)[number];

const exportPadding = 32;
const pixelRatio = 2;

async function withPictures(scene: BoardSceneData): Promise<BoardSceneData> {
  return { ...scene, files: await resolvedImages(scene.files, editableImageUrl) };
}

async function prepared(scene: BoardSceneData, dark: boolean) {
  const excalidraw = await import("./excalidraw-runtime.ts");
  const elements = excalidraw
    .restoreElements(scene.elements, null, { repairBindings: true })
    .filter((element) => !element.isDeleted) as NonDeletedExcalidrawElement[];
  const appState = {
    exportBackground: true,
    exportEmbedScene: false,
    exportWithDarkMode: dark,
    viewBackgroundColor: scene.appState.viewBackgroundColor ?? "#ffffff",
  };
  return { excalidraw, elements, appState, files: (await withPictures(scene)).files as BinaryFiles };
}

function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("canvas_export_failed"));
          return;
        }
        void blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject);
      },
      "image/jpeg",
      0.92,
    );
  });
}

export const boardExportMediaTypes: Record<BoardExportFormat, string> = {
  png: "image/png",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  excalidraw: "application/vnd.excalidraw+json",
};

export function excalidrawFile(scene: BoardSceneData): string {
  const { schemaVersion: _schemaVersion, ...file } = scene;
  return JSON.stringify(file, null, 2);
}

export async function renderBoard(
  scene: BoardSceneData,
  format: BoardExportFormat,
  options: { dark: boolean },
): Promise<Blob> {
  const type = boardExportMediaTypes[format];
  if (format === "excalidraw") return new Blob([excalidrawFile(await withPictures(scene))], { type });
  const { excalidraw, elements, appState, files } = await prepared(scene, options.dark);
  if (format === "png") {
    return excalidraw.exportToBlob({
      elements,
      appState: { ...appState, exportScale: pixelRatio },
      files,
      mimeType: type,
      exportPadding,
    });
  }
  if (format === "svg") {
    const svg = await excalidraw.exportToSvg({ elements, appState, files, exportPadding });
    return new Blob([new XMLSerializer().serializeToString(svg)], { type });
  }
  const canvas = await excalidraw.exportToCanvas({
    elements,
    appState,
    files,
    exportPadding,
    getDimensions: (width: number, height: number) => ({
      width: width * pixelRatio,
      height: height * pixelRatio,
      scale: pixelRatio,
    }),
  });
  const jpeg = await canvasToJpeg(canvas);
  return new Blob([pdfFromJpeg(jpeg, canvas.width, canvas.height, pixelRatio)], { type });
}
