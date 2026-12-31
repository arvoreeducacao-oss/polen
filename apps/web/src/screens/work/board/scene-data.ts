import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFiles } from "@excalidraw/excalidraw/types";
import type { StoredBoardFile } from "@polen/shared/board";
import type { BoardSceneFiles } from "./board-images.ts";
import { boardSceneSource } from "@polen/shared/board";

export type BoardViewSettings = {
  viewBackgroundColor?: string;
  gridSize?: number | null;
  gridModeEnabled?: boolean;
};

export type BoardSceneData = {
  schemaVersion: 1;
  type: "excalidraw";
  version: 2;
  source: string;
  elements: readonly ExcalidrawElement[];
  appState: BoardViewSettings;
  files: BoardSceneFiles;
};

const droppedTypes = new Set<string>(["embeddable", "iframe", "magicframe", "selection"]);
const safeProtocols = new Set(["http:", "https:", "mailto:"]);

export function safeLink(link: string | null): string | null {
  if (!link) return null;
  try {
    return safeProtocols.has(new URL(link.trim()).protocol) ? link.trim() : null;
  } catch {
    return null;
  }
}

export function sceneFromEditor(
  elements: readonly ExcalidrawElement[],
  view: BoardViewSettings,
  files: BinaryFiles,
  stored: ReadonlyMap<string, StoredBoardFile> = new Map(),
): BoardSceneData {
  const kept = elements
    .filter((element) => !element.isDeleted && !droppedTypes.has(element.type))
    .map((element) => (element.link && safeLink(element.link) === null ? { ...element, link: null } : element));
  const usedFiles = new Set<string>(
    kept.flatMap((element) => (element.type === "image" && element.fileId ? [element.fileId] : [])),
  );
  const keptFiles: BoardSceneFiles = {};
  for (const id of usedFiles) {
    const storedFile = stored.get(id);
    const file = files[id];
    if (storedFile) keptFiles[id] = storedFile;
    else if (file?.dataURL.startsWith("data:image/")) keptFiles[id] = file;
  }
  return {
    schemaVersion: 1,
    type: "excalidraw",
    version: 2,
    source: boardSceneSource,
    elements: kept,
    appState: {
      ...(view.viewBackgroundColor ? { viewBackgroundColor: view.viewBackgroundColor } : {}),
      ...(view.gridSize !== undefined ? { gridSize: view.gridSize } : {}),
      ...(view.gridModeEnabled !== undefined ? { gridModeEnabled: view.gridModeEnabled } : {}),
    },
    files: keptFiles,
  };
}

export function contentSignature(elements: readonly ExcalidrawElement[]): string {
  let count = 0;
  let versions = 0;
  let nonces = 0;
  for (const element of elements) {
    if (element.isDeleted) continue;
    count += 1;
    versions += element.version;
    nonces = (nonces + element.versionNonce) % 2_147_483_647;
  }
  return `${count}:${versions}:${nonces}`;
}

function elementText(element: ExcalidrawElement, elements: readonly ExcalidrawElement[]): string {
  if (element.type === "text") return element.originalText || element.text;
  if (element.type === "frame" || element.type === "magicframe") return element.name ?? "";
  const label = elements.find((item) => item.type === "text" && item.containerId === element.id && !item.isDeleted);
  return label?.type === "text" ? label.originalText || label.text : "";
}

export function selectionText(elements: readonly ExcalidrawElement[], ids: readonly string[]): string | null {
  if (ids.length !== 1) return null;
  const element = elements.find((item) => item.id === ids[0]);
  if (!element) return null;
  const text = elementText(element, elements).replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
}
