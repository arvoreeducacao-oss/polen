import { describe, expect, it } from "vitest";
import { halfOf, nextStop, speedOf } from "./stops.ts";

const stops = { half: 470, full: 820 };

describe("nextStop", () => {
  it("settles on the closest stop when the finger lets go slowly", () => {
    expect(nextStop({ ...stops, height: 700, speed: 0 })).toBe("full");
    expect(nextStop({ ...stops, height: 560, speed: 0 })).toBe("half");
    expect(nextStop({ ...stops, height: 400, speed: 0 })).toBe("half");
  });

  it("follows a flick, one stop at a time", () => {
    expect(nextStop({ ...stops, height: 500, speed: -0.9 })).toBe("full");
    expect(nextStop({ ...stops, height: 780, speed: 0.9 })).toBe("half");
    expect(nextStop({ ...stops, height: 440, speed: 0.9 })).toBe("closed");
  });

  it("closes when it is pulled well under half", () => {
    expect(nextStop({ ...stops, height: 300, speed: 0 })).toBe("closed");
  });

  it("stays when a pull down ends in a push up", () => {
    expect(nextStop({ ...stops, height: 300, speed: -0.9 })).toBe("half");
  });
});

describe("halfOf", () => {
  it("keeps the least the sheet needs on a short screen, and never goes past it", () => {
    expect(halfOf(1_000)).toBeCloseTo(560);
    expect(halfOf(1_000, 430)).toBeCloseTo(560);
    expect(halfOf(600, 430)).toBe(430);
    expect(halfOf(400, 430)).toBe(400);
  });
});

describe("speedOf", () => {
  it("reads only how the finger moved right before it let go", () => {
    const touches = [
      { place: 0, at: 0 },
      { place: 300, at: 200 },
      { place: 304, at: 500 },
      { place: 310, at: 560 },
    ];
    expect(speedOf(touches)).toBeCloseTo(0.1);
  });

  it("has no speed for a tap", () => {
    expect(speedOf([])).toBe(0);
    expect(speedOf([{ place: 10, at: 5 }])).toBe(0);
    expect(
      speedOf([
        { place: 10, at: 5 },
        { place: 40, at: 5 },
      ]),
    ).toBe(0);
  });
});
