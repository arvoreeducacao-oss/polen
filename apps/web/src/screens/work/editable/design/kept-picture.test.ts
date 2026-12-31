import { describe, expect, it } from "vitest";
import { keptPicture } from "./kept-picture.ts";

const kept = { src: "blob:1", frameId: "f_phone01", width: 375, height: 812 };

describe("the picture that stays while the next one is drawn", () => {
  it("fills the frame it was drawn for", () => {
    expect(keptPicture(kept, { id: "f_phone01", width: 375, height: 812 })).toEqual({ src: "blob:1" });
  });

  it("keeps its own size when the frame changes size, instead of stretching", () => {
    expect(keptPicture(kept, { id: "f_phone01", width: 750, height: 406 })).toEqual({
      src: "blob:1",
      style: { width: "50%", height: "200%" },
    });
  });

  it("never shows in another frame that took its place in the list", () => {
    expect(keptPicture(kept, { id: "f_phone02", width: 375, height: 812 })).toBeNull();
    expect(keptPicture(null, { id: "f_phone01", width: 375, height: 812 })).toBeNull();
  });
});
