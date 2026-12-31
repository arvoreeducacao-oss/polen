import { describe, expect, it } from "vitest";
import { acceptedImages } from "./comment-draft.ts";

const file = (name: string, type: string, size = 1000) => new File([new Uint8Array(size)], name, { type });

describe("composer images", () => {
  it("takes PNG, JPEG, WebP and GIF images up to 5 MB, four per comment", () => {
    const plan = file("plan.png", "image/png");
    const photo = file("photo.jpg", "image/jpeg");
    const drawing = file("drawing.svg", "image/svg+xml");
    const huge = file("huge.webp", "image/webp", 5_000_001);
    const loop = file("loop.gif", "image/gif");
    expect(acceptedImages([plan, photo, drawing, huge, loop], 0)).toEqual({
      accepted: [plan, photo, loop],
      refused: true,
    });
    expect(acceptedImages([plan, photo], 3)).toEqual({ accepted: [plan], refused: true });
    expect(acceptedImages([plan], 0)).toEqual({ accepted: [plan], refused: false });
  });
});
