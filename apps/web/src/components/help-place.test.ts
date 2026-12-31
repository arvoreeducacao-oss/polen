import { describe, expect, it } from "vitest";
import { placeHelp } from "./help-place.ts";

const viewport = { width: 1280, height: 800 };
const size = { width: 300, height: 120 };

describe("placeHelp", () => {
  it("opens below the button, lined up with its left edge", () => {
    const spot = placeHelp({ left: 400, top: 20, right: 422, bottom: 42 }, size, viewport);
    expect(spot).toEqual({ left: 392, top: 48, side: "bottom" });
  });

  it("stays inside the window near the right edge", () => {
    const spot = placeHelp({ left: 1250, top: 20, right: 1272, bottom: 42 }, size, viewport);
    expect(spot.left).toBe(1280 - 300 - 8);
  });

  it("opens above when there is no room below", () => {
    const spot = placeHelp({ left: 400, top: 740, right: 422, bottom: 762 }, size, viewport);
    expect(spot).toEqual({ left: 392, top: 740 - 6 - 120, side: "top" });
  });

  it("keeps a margin on a phone wider than the panel", () => {
    const spot = placeHelp({ left: 4, top: 20, right: 26, bottom: 42 }, size, { width: 375, height: 700 });
    expect(spot.left).toBe(8);
  });
});
