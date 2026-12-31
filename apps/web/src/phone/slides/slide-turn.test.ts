import { describe, expect, it } from "vitest";
import { slideTurn } from "./slide-turn.ts";

describe("turning a slide with the finger", () => {
  it("goes on to the left and back to the right", () => {
    expect(slideTurn({ dx: -90, dy: 8, turned: false })).toBe("next");
    expect(slideTurn({ dx: 90, dy: 8, turned: false })).toBe("previous");
  });

  it("leaves a short or a vertical move alone", () => {
    expect(slideTurn({ dx: -20, dy: 0, turned: false })).toBeNull();
    expect(slideTurn({ dx: -60, dy: 80, turned: false })).toBeNull();
  });

  it("follows the slide when it lies on its side", () => {
    expect(slideTurn({ dx: 6, dy: -90, turned: true })).toBe("next");
    expect(slideTurn({ dx: 6, dy: 90, turned: true })).toBe("previous");
  });
});
