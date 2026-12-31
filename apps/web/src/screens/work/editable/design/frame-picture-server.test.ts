import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { designPictureSource } from "@polen/shared";
import { drivePictureServer, frameContentDigest, serverFramePicture } from "./frame-picture-server.ts";

const css = ".card{color:red}";
const frame = { id: "f_phone01", html: "<p>Hi</p>", width: 375, height: 812 };

describe("frame pictures from the Drive", () => {
  it("names the content the same way the Drive does", async () => {
    const expected = createHash("sha256").update(designPictureSource(css, frame.html)).digest("hex");
    expect(await frameContentDigest(css, frame.html)).toBe(expected);
  });

  it("asks the Drive for the frame, its size, the width and the content", async () => {
    const asked: string[] = [];
    const fetchImpl = (async (url: string) => {
      asked.push(url);
      return new Response(new Blob(["webp"], { type: "image/webp" }));
    }) as unknown as typeof fetch;
    const picture = await serverFramePicture(drivePictureServer("item_01"), css, frame, 960, fetchImpl);
    expect(picture?.type).toBe("image/webp");
    const content = await frameContentDigest(css, frame.html);
    const path = "/api/drive/items/item_01/design-pictures/f_phone01";
    expect(asked).toEqual([`${path}?width=960&frame=375x812&content=${content}`]);

    await serverFramePicture(drivePictureServer("item_01"), css, { ...frame, width: 572, height: 733 }, 960, fetchImpl);
    expect(asked[1]).toBe(`${path}?width=960&frame=572x733&content=${content}`);
  });

  it("gives up, so the canvas draws the frame itself, when the Drive refuses, fails or answers something else", async () => {
    const answers = [
      async () => new Response(JSON.stringify({ error: "version_conflict" }), { status: 409 }),
      async () => new Response("<html>", { headers: { "content-type": "text/html" } }),
      async () => new Response(new Blob([], { type: "image/webp" })),
      async () => {
        throw new TypeError("offline");
      },
    ];
    for (const answer of answers) {
      const fetchImpl = answer as unknown as typeof fetch;
      expect(await serverFramePicture(drivePictureServer("item_01"), css, frame, 320, fetchImpl)).toBeNull();
    }
  });
});
