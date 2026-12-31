import { describe, expect, it } from "vitest";
import { placeFloating } from "./floating-place.ts";

const viewport = { width: 1280, height: 800 };
const size = { width: 210, height: 240 };
const button = (left: number, top: number) => ({ left, top, right: left + 30, bottom: top + 30 });

describe("placeFloating", () => {
  it("opens below and right-aligned when there is room", () => {
    const placed = placeFloating(button(600, 100), size, viewport, { side: "bottom", align: "end" });
    expect(placed).toMatchObject({ side: "bottom", align: "end", top: 134, left: 420 });
  });

  it("flips to the other side horizontally when the menu would leave the screen", () => {
    const placed = placeFloating(button(20, 100), size, viewport, { side: "bottom", align: "end" });
    expect(placed.align).toBe("start");
    expect(placed.left).toBe(20);
  });

  it("flips above when there is no room below", () => {
    const placed = placeFloating(button(600, 700), size, viewport, { side: "bottom", align: "end" });
    expect(placed.side).toBe("top");
    expect(placed.top).toBe(700 - 4 - 240);
  });

  it("stays inside the screen on a phone and limits its height to the room it has", () => {
    const phone = { width: 375, height: 667 };
    const placed = placeFloating(button(340, 300), { width: 360, height: 900 }, phone, {
      side: "bottom",
      align: "start",
    });
    expect(placed.left).toBeGreaterThanOrEqual(8);
    expect(placed.left + 360).toBeLessThanOrEqual(375);
    expect(placed.maxHeight).toBeLessThan(900);
    expect(placed.top + Math.min(900, placed.maxHeight)).toBeLessThanOrEqual(667);
  });
});
