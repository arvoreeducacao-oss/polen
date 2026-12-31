import { describe, expect, it } from "vitest";
import { passageBarTop } from "./passage-place.ts";

const room = { head: 100, floor: 700 };

describe("passageBarTop", () => {
  it("sits under the last line, clear of the handles", () => {
    expect(passageBarTop({ ...room, first: 300, last: 340 })).toBe(354);
  });

  it("stays above the box at the bottom", () => {
    expect(passageBarTop({ ...room, first: 600, last: 690 })).toBe(652);
    expect(passageBarTop({ ...room, first: 120, last: 1400 })).toBe(652);
  });

  it("stays under the header", () => {
    expect(passageBarTop({ ...room, first: 20, last: 101 })).toBe(115);
  });

  it("goes away with the passage", () => {
    expect(passageBarTop({ ...room, first: 20, last: 90 })).toBeNull();
    expect(passageBarTop({ ...room, first: 720, last: 760 })).toBeNull();
  });
});
