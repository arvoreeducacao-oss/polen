import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFiles } from "@excalidraw/excalidraw/types";
import { describe, expect, it } from "vitest";
import { contentSignature, safeLink, sceneFromEditor, selectionText } from "./scene-data.ts";

function element(overrides: Record<string, unknown>): ExcalidrawElement {
  return {
    id: "r1",
    type: "rectangle",
    x: 0,
    y: 0,
    width: 100,
    height: 60,
    version: 1,
    versionNonce: 10,
    isDeleted: false,
    link: null,
    ...overrides,
  } as unknown as ExcalidrawElement;
}

const files = {
  used: { id: "used", mimeType: "image/png", dataURL: "data:image/png;base64,AAAA", created: 1 },
  unused: { id: "unused", mimeType: "image/png", dataURL: "data:image/png;base64,BBBB", created: 1 },
} as unknown as BinaryFiles;

describe("sceneFromEditor", () => {
  it("keeps what the person drew and leaves out deleted elements, embeds and unused files", () => {
    const scene = sceneFromEditor(
      [
        element({ id: "kept" }),
        element({ id: "gone", isDeleted: true }),
        element({ id: "web", type: "embeddable", link: "https://northwind.example" }),
        element({ id: "picture", type: "image", fileId: "used" }),
      ],
      { viewBackgroundColor: "#ffffff", gridSize: 20, gridModeEnabled: false },
      files,
    );
    expect(scene.type).toBe("excalidraw");
    expect(scene.version).toBe(2);
    expect(scene.elements.map((item) => item.id)).toEqual(["kept", "picture"]);
    expect(Object.keys(scene.files)).toEqual(["used"]);
    expect(scene.appState).toEqual({ viewBackgroundColor: "#ffffff", gridSize: 20, gridModeEnabled: false });
  });

  it("keeps a stored picture as its stored file, even before the editor has loaded it", () => {
    const stored = new Map([
      ["used", { id: "used", mimeType: "image/png" as const, fileId: "file_0123456789abcdef", created: 1 }],
      ["later", { id: "later", mimeType: "image/jpeg" as const, fileId: "file_fedcba9876543210", created: 2 }],
    ]);
    const scene = sceneFromEditor(
      [element({ id: "a", type: "image", fileId: "used" }), element({ id: "b", type: "image", fileId: "later" })],
      {},
      files,
      stored,
    );
    expect(scene.files).toEqual({ used: stored.get("used"), later: stored.get("later") });
  });

  it("drops links that are not web or mail links", () => {
    const scene = sceneFromEditor(
      [element({ id: "a", link: "javascript:alert(1)" }), element({ id: "b", link: "https://northwind.example/plan" })],
      {},
      {},
    );
    expect(scene.elements.map((item) => item.link)).toEqual([null, "https://northwind.example/plan"]);
    expect(safeLink("mailto:ana@northwind.example")).toBe("mailto:ana@northwind.example");
    expect(safeLink("file:///etc/passwd")).toBeNull();
  });
});

describe("contentSignature", () => {
  it("changes when an element changes, appears or is deleted, and ignores deleted ones", () => {
    const base = [element({ id: "a" }), element({ id: "b" })];
    const signature = contentSignature(base);
    expect(contentSignature([element({ id: "a", version: 2, versionNonce: 11 }), element({ id: "b" })])).not.toBe(
      signature,
    );
    expect(contentSignature([...base, element({ id: "c" })])).not.toBe(signature);
    expect(contentSignature([element({ id: "a" }), element({ id: "b", isDeleted: true, version: 2 })])).not.toBe(
      signature,
    );
    expect(contentSignature([...base, element({ id: "old", isDeleted: true })])).toBe(signature);
  });
});

describe("selectionText", () => {
  it("names one selected element by its text and leaves several to a count", () => {
    const elements = [
      element({ id: "box", boundElements: [{ id: "label", type: "text" }] }),
      element({ id: "label", type: "text", text: "Kickoff\ncall", originalText: "Kickoff call", containerId: "box" }),
      element({ id: "area", type: "frame", name: "Northwind launch" }),
      element({ id: "pen", type: "freedraw" }),
    ];
    expect(selectionText(elements, ["box"])).toBe("Kickoff call");
    expect(selectionText(elements, ["area"])).toBe("Northwind launch");
    expect(selectionText(elements, ["pen"])).toBeNull();
    expect(selectionText(elements, ["box", "area"])).toBeNull();
  });
});
