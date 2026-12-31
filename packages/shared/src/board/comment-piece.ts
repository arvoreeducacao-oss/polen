import { maxDriveBoardLabelChars, type DriveBoardAnchor, type DriveBoardPieceKind } from "../drive.ts";
import { isSticky } from "./elements.ts";
import { boardElementText } from "./model-view.ts";
import type { BoardElement } from "./scene.ts";

export function boardPieceKind(element: BoardElement): DriveBoardPieceKind {
  if (isSticky(element)) return "note";
  switch (element.type) {
    case "rectangle":
    case "diamond":
    case "ellipse":
      return "shape";
    case "freedraw":
      return "drawing";
    default:
      return element.type;
  }
}

function boundTo(element: BoardElement): string | null {
  return element.type === "text" ? element.containerId : null;
}

export function boardPieces(elements: readonly BoardElement[]): Map<string, DriveBoardPieceKind> {
  const pieces = new Map<string, DriveBoardPieceKind>();
  for (const element of elements) {
    if (element.isDeleted || boundTo(element)) continue;
    pieces.set(element.id, boardPieceKind(element));
  }
  return pieces;
}

export function boardPieceAnchor(elements: readonly BoardElement[], ids: readonly string[]): DriveBoardAnchor | null {
  const live = new Map(elements.filter((element) => !element.isDeleted).map((element) => [element.id, element]));
  const chosen = new Set<string>();
  for (const id of ids) {
    const element = live.get(id);
    if (!element) continue;
    const container = boundTo(element);
    chosen.add(container && live.has(container) ? container : id);
  }
  if (chosen.size !== 1) return null;
  const [id] = chosen;
  const element = id === undefined ? undefined : live.get(id);
  if (!element) return null;
  const label = boardElementText(element, elements).replace(/\s+/g, " ").trim().slice(0, maxDriveBoardLabelChars);
  return { piece: element.id, kind: boardPieceKind(element), label };
}
