import { describe, expect, it } from "vitest";
import { emptyBoardScene, parseBoardScene, readBoardScene, safeBoardLink, serializeBoardScene } from "./scene.ts";

function rectangle(overrides: Record<string, unknown> = {}) {
  return {
    id: "r1",
    type: "rectangle",
    x: 10,
    y: 20,
    width: 160,
    height: 80,
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "#e7f2ea",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roundness: { type: 3 },
    roughness: 1,
    opacity: 100,
    seed: 12,
    version: 3,
    versionNonce: 99,
    index: "a0",
    isDeleted: false,
    groupIds: [],
    frameId: null,
    boundElements: null,
    updated: 1,
    link: null,
    locked: false,
    ...overrides,
  };
}

function scene(elements: unknown[], files: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    type: "excalidraw",
    version: 2,
    source: "https://northwind.example",
    elements,
    appState: {},
    files,
  };
}

describe("board scene", () => {
  it("reads a scene saved by the editor and keeps fields it does not know", () => {
    const result = readBoardScene(scene([rectangle({ futureField: "kept" })]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.scene.elements[0]).toMatchObject({ id: "r1", type: "rectangle", futureField: "kept" });
  });

  it("drops elements that would embed a web page", () => {
    const result = readBoardScene(
      scene([
        rectangle(),
        rectangle({ id: "e1", type: "embeddable", link: "https://example.com" }),
        rectangle({ id: "i1", type: "iframe" }),
      ]),
    );
    expect(result.ok && result.scene.elements.map((element) => element.id)).toEqual(["r1"]);
  });

  it("refuses element types it does not know", () => {
    const result = readBoardScene(scene([rectangle({ type: "hologram" })]));
    expect(result.ok).toBe(false);
  });

  it("keeps only web and mail links", () => {
    expect(safeBoardLink("https://northwind.example/plan")).toBe("https://northwind.example/plan");
    expect(safeBoardLink("mailto:ana@northwind.example")).toBe("mailto:ana@northwind.example");
    expect(safeBoardLink("javascript:alert(1)")).toBeNull();
    expect(safeBoardLink("not a link")).toBeNull();
    const result = readBoardScene(scene([rectangle({ link: "javascript:alert(1)" })]));
    expect(result.ok && result.scene.elements[0]?.link).toBeNull();
  });

  it("accepts images embedded in the file or kept as a stored file", () => {
    const embedded = { id: "f1", mimeType: "image/png", dataURL: "data:image/png;base64,iVBORw0KGgo=", created: 1 };
    expect(readBoardScene(scene([], { f1: embedded })).ok).toBe(true);
    expect(readBoardScene(scene([], { f1: { ...embedded, dataURL: "https://tracker.example/pixel.png" } })).ok).toBe(
      false,
    );
    expect(
      readBoardScene(
        scene([], { f1: { ...embedded, mimeType: "text/html", dataURL: "data:text/html;base64,PGgxPg==" } }),
      ).ok,
    ).toBe(false);
    const stored = { id: "f2", mimeType: "image/jpeg", fileId: "file_0123456789abcdef", created: 1 };
    expect(readBoardScene(scene([], { f2: stored })).ok).toBe(true);
    expect(readBoardScene(scene([], { f2: { ...stored, fileId: "../secrets" } })).ok).toBe(false);
    expect(readBoardScene(scene([], { f2: { ...stored, mimeType: "image/svg+xml" } })).ok).toBe(false);
  });

  it("fills the defaults of a sparse element", () => {
    const result = readBoardScene(scene([{ id: "t1", type: "text", x: 0, y: 0, text: "Kickoff" }]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.scene.elements[0]).toMatchObject({
      fontFamily: 5,
      textAlign: "left",
      isDeleted: false,
      groupIds: [],
    });
  });

  it("keeps only the view settings of the app state", () => {
    const result = readBoardScene({
      ...scene([]),
      appState: { viewBackgroundColor: "#ffffff", collaborators: [1], zoom: 2 },
    });
    expect(result.ok && result.scene.appState).toEqual({ viewBackgroundColor: "#ffffff" });
  });

  it("refuses content without the board schema version", () => {
    const { schemaVersion: _schemaVersion, ...withoutVersion } = scene([rectangle()]);
    expect(readBoardScene(withoutVersion).ok).toBe(false);
  });

  it("round-trips through text", () => {
    const empty = emptyBoardScene();
    const result = parseBoardScene(serializeBoardScene(empty));
    expect(result).toEqual({ ok: true, scene: empty });
    expect(parseBoardScene("{not json").ok).toBe(false);
  });
});
