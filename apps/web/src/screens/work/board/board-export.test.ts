import { describe, expect, it, vi } from "vitest";
import { boardExportMediaTypes, excalidrawFile, renderBoard } from "./board-export.ts";
import type { BoardSceneData } from "./scene-data.ts";

const scene: BoardSceneData = {
  schemaVersion: 1,
  type: "excalidraw",
  version: 2,
  source: "moss",
  elements: [],
  appState: { viewBackgroundColor: "#ffffff" },
  files: {},
};

describe("board export", () => {
  it("writes the Excalidraw file without the Pólen schema version", async () => {
    const file = JSON.parse(excalidrawFile(scene)) as Record<string, unknown>;
    expect(Object.keys(file)).toEqual(["type", "version", "source", "elements", "appState", "files"]);
    const blob = await renderBoard(scene, "excalidraw", { dark: false });
    expect(blob.type).toBe("application/vnd.excalidraw+json");
    expect(JSON.parse(await blob.text())).toEqual(file);
  });

  it("puts a stored picture inside the Excalidraw file, so the file opens anywhere", async () => {
    const fetchMock = vi.fn(async () => new Response(new Blob(["png"], { type: "image/png" })));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const withPhoto: BoardSceneData = {
        ...scene,
        files: { photo: { id: "photo", mimeType: "image/png", fileId: "file_0123456789abcdef", created: 1 } },
      };
      const blob = await renderBoard(withPhoto, "excalidraw", { dark: false });
      const file = JSON.parse(await blob.text()) as { files: Record<string, { dataURL?: string; fileId?: string }> };
      expect(fetchMock).toHaveBeenCalledWith("/api/files/file_0123456789abcdef");
      expect(file.files.photo?.dataURL).toBe("data:image/png;base64,cG5n");
      expect(file.files.photo?.fileId).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("names a media type for every format", () => {
    expect(boardExportMediaTypes).toEqual({
      png: "image/png",
      svg: "image/svg+xml",
      pdf: "application/pdf",
      excalidraw: "application/vnd.excalidraw+json",
    });
  });
});
