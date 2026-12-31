import type { BinaryFiles } from "@excalidraw/excalidraw/types";
import { describe, expect, it, vi } from "vitest";
import { embeddedImages, imageFileOf, imagesToStore, storedFileIdsIn, storedImages } from "./board-images.ts";

const stored = { id: "photo", mimeType: "image/jpeg" as const, fileId: "file_0123456789abcdef", created: 1 };
const pasted = { id: "pasted", mimeType: "image/png", dataURL: "data:image/png;base64,AAAA", created: 2 };
const drawing = { id: "drawing", mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,PHN2Zy8+", created: 3 };

describe("board images", () => {
  it("tells stored pictures from pictures kept inside the board", () => {
    const files = { photo: stored, pasted, drawing } as never;
    expect(storedImages(files)).toEqual([stored]);
    expect(embeddedImages(files).map((file) => file.id)).toEqual(["pasted", "drawing"]);
  });

  it("stores only used, embedded raster pictures that are not stored yet", () => {
    const files = { pasted, drawing, unused: { ...pasted, id: "unused" } } as unknown as BinaryFiles;
    const toStore = imagesToStore(new Set(["pasted", "drawing", "photo"]), files, new Map([["photo", stored]]));
    expect(toStore.map((file) => file.id)).toEqual(["pasted"]);
    expect(imagesToStore(new Set(["pasted"]), files, new Map([["pasted", { ...stored, id: "pasted" }]]))).toEqual([]);
  });

  it("reads the stored file ids of a live board and ignores anything else", () => {
    expect(
      storedFileIdsIn({
        photo: stored,
        again: { ...stored, id: "again" },
        pasted,
        forged: { ...stored, id: "forged", fileId: "../../etc/passwd" },
      }),
    ).toEqual(["file_0123456789abcdef"]);
    expect(storedFileIdsIn(null)).toEqual([]);
  });

  it("turns a pasted picture into a file without fetching it, since the page may not fetch data addresses", async () => {
    const fetchMock = vi.fn(() => Promise.reject(new Error("Refused by the content security policy")));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const file = imageFileOf({ ...pasted, dataURL: "data:image/png;base64,cG5n" } as never);
      expect(file.type).toBe("image/png");
      expect(file.name).toBe("board-image.png");
      expect(await file.text()).toBe("png");
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
