import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { liveRoomSnapshot, liveRoomState } from "@polen/shared/live-room";
import { bringBoardCopy, compareBoardCopy } from "./copy-changes.ts";

function shape(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    type: "rectangle",
    x: 0,
    y: 0,
    width: 100,
    height: 60,
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    version: 1,
    versionNonce: 1,
    isDeleted: false,
    boundElements: null,
    ...overrides,
  };
}

function label(id: string, containerId: string, text: string) {
  return shape(id, { type: "text", containerId, text, originalText: text });
}

function board(elements: unknown[], files: Record<string, unknown> = {}) {
  return { schemaVersion: 1, type: "excalidraw", version: 2, source: "moss", elements, appState: {}, files };
}

function roomOf(scene: object): Y.Doc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, liveRoomState("board", scene));
  return doc;
}

function snapshot(doc: Y.Doc) {
  const room = liveRoomSnapshot(doc);
  if (!room) throw new Error("no room");
  return room;
}

function roomElements(doc: Y.Doc) {
  return (snapshot(doc).content as { elements: { id: string; x: number; text?: string; version: number }[] }).elements;
}

describe("board copies", () => {
  const base = board([shape("a"), label("a-label", "a", "Kickoff"), shape("b"), shape("c")]);

  it("finds the shapes only the copy changed, and the ones others changed later", () => {
    const copy = board([
      shape("a", { x: 300 }),
      label("a-label", "a", "Kickoff"),
      shape("c"),
      shape("d", { type: "ellipse" }),
    ]);
    const room = roomOf(board([shape("a"), label("a-label", "a", "Kickoff"), shape("b", { x: 50 }), shape("c")]));
    const { mine, later } = compareBoardCopy(base, copy, snapshot(room));
    expect(mine.map((change) => change.id).sort()).toEqual(["a", "b", "d"]);
    expect(mine.find((change) => change.id === "a")).toMatchObject({
      copy: { type: "rectangle", text: "Kickoff" },
      now: { type: "rectangle", text: "Kickoff" },
    });
    expect(mine.find((change) => change.id === "b")?.copy).toBeNull();
    expect(mine.find((change) => change.id === "d")?.now).toBeNull();
    expect(later).toEqual([]);
  });

  it("leaves out what the board already has and lists what others changed after the copy", () => {
    const copy = board([shape("a", { x: 300 }), label("a-label", "a", "Kickoff"), shape("b"), shape("c")]);
    const room = roomOf(
      board([shape("a", { x: 300 }), label("a-label", "a", "Kickoff"), shape("b"), shape("c", { x: 80 })]),
    );
    const { mine, later } = compareBoardCopy(base, copy, snapshot(room));
    expect(mine).toEqual([]);
    expect(later.map((change) => change.id)).toEqual(["c"]);
  });

  it("brings the copy's shapes into the board and keeps what others did", () => {
    const copy = board(
      [
        shape("a", { x: 300 }),
        label("a-label", "a", "Kickoff, moved"),
        shape("c"),
        shape("photo", { type: "image", fileId: "f1" }),
      ],
      { f1: { id: "f1", mimeType: "image/png", fileId: "file_0123456789abcdef", created: 1 } },
    );
    const room = roomOf(
      board([shape("a", { version: 4 }), label("a-label", "a", "Kickoff"), shape("b"), shape("c", { x: 80 })]),
    );
    expect(bringBoardCopy(room, base, copy)).toBe(true);
    const elements = roomElements(room);
    expect(elements.map((element) => element.id)).toEqual(["a", "a-label", "c", "photo"]);
    expect(elements.find((element) => element.id === "a")).toMatchObject({ x: 300, version: 5 });
    expect(elements.find((element) => element.id === "a-label")?.text).toBe("Kickoff, moved");
    expect(elements.find((element) => element.id === "c")?.x).toBe(80);
    expect((snapshot(room).content as { files: Record<string, unknown> }).files.f1).toMatchObject({
      fileId: "file_0123456789abcdef",
    });
    expect(compareBoardCopy(base, copy, snapshot(room)).mine).toEqual([]);
  });

  it("does not bring back a shape someone deleted from the board", () => {
    const copy = board([shape("a", { x: 300 }), label("a-label", "a", "Kickoff"), shape("b"), shape("c")]);
    const room = roomOf(board([shape("b"), shape("c")]));
    const { mine } = compareBoardCopy(base, copy, snapshot(room));
    expect(mine.map((change) => change.id)).toEqual(["a"]);
    expect(mine[0]?.now).toBeNull();
    expect(bringBoardCopy(room, base, copy)).toBe(true);
    expect(roomElements(room).map((element) => element.id)).toEqual(["b", "c"]);
  });

  it("brings a shape the copy restored, even when the base still lists it as deleted", () => {
    const withDeleted = board([shape("a"), shape("b", { isDeleted: true })]);
    const copy = board([shape("a"), shape("b")]);
    const room = roomOf(board([shape("a")]));
    const { mine } = compareBoardCopy(withDeleted, copy, snapshot(room));
    expect(mine).toMatchObject([{ id: "b", inBase: false, now: null }]);
    expect(bringBoardCopy(room, withDeleted, copy)).toBe(true);
    expect(roomElements(room).map((element) => element.id)).toEqual(["a", "b"]);
  });
});
