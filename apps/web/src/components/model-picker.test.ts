import { describe, expect, it } from "vitest";
import { popoverShift } from "./model-picker.tsx";

describe("model picker popover", () => {
  it("stays anchored to the button when there is room", () => {
    expect(popoverShift(900, 1280)).toBe(0);
  });

  it("slides right on a phone so its left edge stays on screen", () => {
    const shift = popoverShift(285, 390);
    const width = 390 - 32;
    expect(285 + shift - width).toBe(16);
    expect(285 + shift).toBeLessThanOrEqual(390 - 16);
  });
});
