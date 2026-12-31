import { describe, expect, it } from "vitest";
import { pieceDistances } from "./piece-distance.ts";

const button = { x: 100, y: 40, w: 90, h: 35 };

describe("pieceDistances", () => {
  it("measures the gap to a piece beside or below, at the middle of what they share", () => {
    expect(pieceDistances(button, { x: 214, y: 30, w: 40, h: 60 })).toEqual([
      { x1: 190, y1: 57.5, x2: 214, y2: 57.5, value: 24 },
    ]);
    expect(pieceDistances(button, { x: 120, y: 91.5, w: 200, h: 20 })).toEqual([
      { x1: 155, y1: 75, x2: 155, y2: 91.5, value: 16.5 },
    ]);
  });

  it("measures both gaps to a piece off to a corner", () => {
    const lines = pieceDistances(button, { x: 0, y: 0, w: 60, h: 20 });
    expect(lines.map((item) => item.value)).toEqual([40, 20]);
  });

  it("measures from a piece to every side of the piece around it", () => {
    expect(pieceDistances(button, { x: 80, y: 30, w: 140, h: 60 }).map((item) => item.value)).toEqual([10, 30, 15, 20]);
    expect(pieceDistances({ x: 80, y: 30, w: 140, h: 60 }, button).map((item) => item.value)).toEqual([10, 30, 15, 20]);
  });

  it("shows nothing for pieces that overlap without one holding the other, or that touch", () => {
    expect(pieceDistances(button, { x: 150, y: 50, w: 100, h: 100 })).toEqual([]);
    expect(pieceDistances(button, { x: 190, y: 40, w: 10, h: 35 })).toEqual([]);
  });
});
