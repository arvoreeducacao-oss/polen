import { describe, expect, it } from "vitest";
import { clock } from "./dictation-bar.tsx";
import { loudness, nextLevels } from "./sound-wave.tsx";

describe("clock", () => {
  it("reads as minutes and seconds", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(7)).toBe("0:07");
    expect(clock(75)).toBe("1:15");
  });
});

describe("loudness", () => {
  it("is zero in silence and full in a loud sample, on either side of the middle", () => {
    expect(loudness(new Uint8Array([128, 128]))).toBe(0);
    expect(loudness(new Uint8Array([128, 160]))).toBe(0.5);
    expect(loudness(new Uint8Array([0, 128]))).toBe(1);
    expect(loudness(new Uint8Array([255, 128]))).toBe(1);
  });
});

describe("nextLevels", () => {
  it("moves the wave one step and keeps its length", () => {
    expect(nextLevels([0.2, 0.4, 0.6], 0.9)).toEqual([0.4, 0.6, 0.9]);
  });

  it("never lets a bar disappear", () => {
    expect(nextLevels([0.5, 0.5], 0)[1]).toBeGreaterThan(0);
  });
});
