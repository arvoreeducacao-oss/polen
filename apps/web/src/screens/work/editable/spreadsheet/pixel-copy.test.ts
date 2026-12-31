import { describe, expect, it } from "vitest";
import { isWholePixels, wholePixelCopy, type PixelCopy } from "./pixel-copy.ts";

const inPixels = (copy: PixelCopy, ratio: number) => copy.map((value) => value * ratio);

describe("wholePixelCopy", () => {
  it("lands on whole pixels at every zoom, so no column of a letter is dropped or repeated", () => {
    for (const ratio of [1, 1.1, 1.25, 1.5, 1.75, 2, 2.2, 2.5]) {
      for (const value of inPixels(wholePixelCopy([100, 100, 1524.8, 685.6, 46, 20, 1524.8, 685.6], ratio), ratio)) {
        expect(Math.abs(value - Math.round(value))).toBeLessThan(1e-6);
      }
    }
  });

  it("copies without stretching and leaves no gap between frozen and scrolling cells", () => {
    const frozen = wholePixelCopy([0, 0, 180.3, 90, 46, 20, 180.3, 90], 1.25);
    const scrolling = wholePixelCopy([100, 0, 900, 90, 226.3, 20, 900, 90], 1.25);
    expect(frozen.slice(2, 4)).toEqual(frozen.slice(6, 8));
    expect(frozen[4] + frozen[6]).toBeCloseTo(scrolling[4], 9);
  });

  it("changes nothing when the copy already lands on whole pixels", () => {
    const copy: PixelCopy = [100, 100, 1500, 600, 46, 20, 1500, 600];
    expect(wholePixelCopy(copy, 2)).toEqual(copy);
  });
});

describe("isWholePixels", () => {
  it("tells a scroll that moves whole pixels from one that lands between two", () => {
    expect([37 * 2, 40 * 1.25, 10 * 1.100000023841858].map(isWholePixels)).toEqual([true, true, true]);
    expect([37 * 1.25, 1 * 1.5].map(isWholePixels)).toEqual([false, false]);
  });
});
