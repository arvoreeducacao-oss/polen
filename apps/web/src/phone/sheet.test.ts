import { describe, expect, it } from "vitest";
import { dragCloses } from "./sheet.tsx";

describe("dragCloses", () => {
  it("closes on a long pull or a quick flick", () => {
    expect(dragCloses({ distance: 140, ms: 900 })).toBe(true);
    expect(dragCloses({ distance: 60, ms: 60 })).toBe(true);
  });

  it("stays on a slow short pull, a tap or a push up", () => {
    expect(dragCloses({ distance: 60, ms: 400 })).toBe(false);
    expect(dragCloses({ distance: 6, ms: 4 })).toBe(false);
    expect(dragCloses({ distance: -80, ms: 50 })).toBe(false);
  });
});
