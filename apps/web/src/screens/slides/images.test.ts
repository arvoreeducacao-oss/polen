import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchImage } from "./images.ts";

const webp = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2, 3]);

function answer(bytes: Uint8Array<ArrayBuffer>, type: string, status = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(bytes, { status, headers: { "content-type": type } }))),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchImage", () => {
  it("knows an image the Drive sends as a plain attachment, and keeps its bytes", async () => {
    answer(webp, "application/octet-stream");
    const image = await fetchImage("/api/drive/items/item_1/blobs/abc");
    expect(image?.type).toBe("image/webp");
    expect(new Uint8Array((await image?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(webp);
  });

  it.each([
    ["image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d]],
    ["image/jpeg", [0xff, 0xd8, 0xff, 0xe0]],
    ["image/gif", [0x47, 0x49, 0x46, 0x38, 0x39]],
  ])("knows %s by its first bytes", async (type, bytes) => {
    answer(Uint8Array.from(bytes), "application/octet-stream");
    expect((await fetchImage("/blob"))?.type).toBe(type);
  });

  it("keeps the type of a file that says it is an image", async () => {
    answer(webp, "image/webp");
    expect((await fetchImage("/api/files/file_1"))?.type).toBe("image/webp");
  });

  it("refuses what is not an image, and a file it cannot read", async () => {
    answer(new TextEncoder().encode("<svg onload=alert(1)>"), "application/octet-stream");
    expect(await fetchImage("/blob")).toBeNull();
    answer(webp, "application/octet-stream", 404);
    expect(await fetchImage("/blob")).toBeNull();
  });
});
