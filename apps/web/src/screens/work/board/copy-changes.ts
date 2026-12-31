import type * as Y from "yjs";
import { boardKindSpec, type BoardScene } from "@polen/shared";
import { liveRoomSnapshot, writeLiveRoomChange, type LiveRoomSnapshot } from "@polen/shared/live-room";

type BoardElement = Record<string, unknown> & { id: string; type?: unknown };
type BoardContent = { elements: BoardElement[]; files: Record<string, unknown> };

export type BoardShapeView = { type: string; text: string };

export type BoardChange = { id: string; inBase: boolean; copy: BoardShapeView | null; now: BoardShapeView | null };

export type BoardCopyComparison = { mine: BoardChange[]; later: BoardChange[] };

function contentOf(scene: { elements?: unknown; files?: unknown }): BoardContent {
  const elements = Array.isArray(scene.elements)
    ? scene.elements.filter(
        (element): element is BoardElement =>
          typeof element === "object" && element !== null && typeof (element as BoardElement).id === "string",
      )
    : [];
  const files = typeof scene.files === "object" && scene.files !== null ? (scene.files as Record<string, unknown>) : {};
  return { elements, files };
}

function signatures(content: BoardContent): Map<string, string> {
  return new Map(boardKindSpec.changes?.entries({ elements: content.elements } as unknown as BoardScene) ?? []);
}

type ShapeIndex = { byId: Map<string, BoardElement>; labels: Map<string, BoardElement> };

function indexOf(content: BoardContent): ShapeIndex {
  const byId = new Map<string, BoardElement>();
  const labels = new Map<string, BoardElement>();
  for (const element of content.elements) {
    if (element.isDeleted) continue;
    byId.set(element.id, element);
    if (element.type === "text" && typeof element.containerId === "string") labels.set(element.containerId, element);
  }
  return { byId, labels };
}

function textOf(element: BoardElement | undefined): string {
  const text = element?.originalText || element?.text;
  return typeof text === "string" ? text.trim() : "";
}

function shapeView(index: ShapeIndex, id: string): BoardShapeView | null {
  const element = index.byId.get(id);
  if (!element) return null;
  const own = element.type === "text" ? textOf(element) : typeof element.name === "string" ? element.name.trim() : "";
  return {
    type: typeof element.type === "string" ? element.type : "",
    text: own || textOf(index.labels.get(element.id)),
  };
}

function roomBoard(room: LiveRoomSnapshot): BoardContent | null {
  return room.kind === "board" ? contentOf(room.content as { elements?: unknown; files?: unknown }) : null;
}

export function compareBoardCopy(
  base: { elements?: unknown },
  copy: { elements?: unknown },
  room: LiveRoomSnapshot,
): BoardCopyComparison {
  const now = roomBoard(room);
  if (!now) return { mine: [], later: [] };
  const baseContent = contentOf(base);
  const copyContent = contentOf(copy);
  const baseShapes = signatures(baseContent);
  const copyShapes = signatures(copyContent);
  const roomShapes = signatures(now);
  const copyIndex = indexOf(copyContent);
  const roomIndex = indexOf(now);
  const ids = [...new Set([...baseShapes.keys(), ...copyShapes.keys(), ...roomShapes.keys()])];
  const mine: BoardChange[] = [];
  const later: BoardChange[] = [];
  for (const id of ids) {
    const inBase = baseShapes.get(id);
    const inCopy = copyShapes.get(id);
    const inRoom = roomShapes.get(id);
    const change = { id, inBase: inBase !== undefined, copy: shapeView(copyIndex, id), now: shapeView(roomIndex, id) };
    if (inCopy !== inBase && inCopy !== inRoom) mine.push(change);
    else if (inRoom !== inBase && inCopy === inBase) later.push(change);
  }
  return { mine, later };
}

function withLabels(content: BoardContent, ids: ReadonlySet<string>): Set<string> {
  const all = new Set(ids);
  for (const element of content.elements) {
    if (element.type === "text" && typeof element.containerId === "string" && ids.has(element.containerId)) {
      all.add(element.id);
    }
  }
  return all;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function bringBoardCopy(
  doc: Y.Doc,
  base: { elements?: unknown },
  copy: { elements?: unknown; files?: unknown },
  origin: unknown = null,
): boolean {
  const room = liveRoomSnapshot(doc);
  const now = room ? roomBoard(room) : null;
  if (!room || !now) return false;
  const copyContent = contentOf(copy);
  const { mine } = compareBoardCopy(base, copy, room);
  const brought = mine.filter((change) => !(change.copy !== null && change.now === null && change.inBase));
  if (brought.length === 0) return true;
  const broughtIds = new Set(brought.map((change) => change.id));
  const removed = withLabels(now, broughtIds);
  const replaced = withLabels(
    copyContent,
    new Set(brought.filter((change) => change.copy !== null).map((change) => change.id)),
  );
  const fromCopy = new Map(
    copyContent.elements.filter((element) => replaced.has(element.id)).map((element) => [element.id, element]),
  );
  const roomVersions = new Map(now.elements.map((element) => [element.id, numberOr(element.version, 1)]));
  const bumped = (element: BoardElement): BoardElement => ({
    ...element,
    version: Math.max(numberOr(element.version, 1), roomVersions.get(element.id) ?? 0) + 1,
    versionNonce: Math.floor(Math.random() * 2 ** 31),
    updated: Date.now(),
  });
  const elements: BoardElement[] = [];
  for (const element of now.elements) {
    const replacement = fromCopy.get(element.id);
    if (replacement) {
      elements.push(bumped(replacement));
      fromCopy.delete(element.id);
    } else if (!removed.has(element.id)) elements.push(element);
  }
  for (const element of fromCopy.values()) elements.push(bumped(element));
  const files = { ...now.files };
  for (const element of elements) {
    if (element.type !== "image" || typeof element.fileId !== "string" || files[element.fileId]) continue;
    const file = copyContent.files[element.fileId];
    if (file) files[element.fileId] = file;
  }
  const next = { ...(room.content as object), elements, files };
  return writeLiveRoomChange(doc, room, next, origin) !== null;
}
