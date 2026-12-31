import { describe, expect, it } from "vitest";
import {
  drawnStroke,
  videoMarkArea,
  videoMarkBox,
  videoMarkLimits,
  VideoMarkStroke,
  videoMomentTarget,
} from "./mark.ts";

const loop = (points: number) =>
  Array.from({ length: points }, (_, index): [number, number] => {
    const turn = (index / (points - 1)) * Math.PI * 2;
    return [0.4 + Math.cos(turn) * 0.1, 0.5 + Math.sin(turn) * 0.2];
  });

describe("a mark on a video", () => {
  it("keeps the shape of a loop with few points", () => {
    const stroke = drawnStroke(loop(900));
    expect(stroke.length).toBeGreaterThan(12);
    expect(stroke.length).toBeLessThan(80);
    const box = videoMarkBox([stroke]);
    expect(box?.left).toBeCloseTo(0.3, 2);
    expect(box?.top).toBeCloseTo(0.3, 2);
    expect(box?.right).toBeCloseTo(0.5, 2);
    expect(box?.bottom).toBeCloseTo(0.7, 2);
  });

  it("never passes the limit, not even with a scribble, and stays on the canvas", () => {
    const scribble = Array.from({ length: 4000 }, (_, index): [number, number] => [
      index / 3000,
      0.5 + Math.sin(index * 1.7) * 0.7,
    ]);
    const stroke = drawnStroke(scribble);
    expect(stroke.length).toBeLessThanOrEqual(videoMarkLimits.points);
    expect(VideoMarkStroke.safeParse(stroke).success).toBe(true);
  });

  it("keeps a single touch as one point", () => {
    expect(drawnStroke([[0.25, 0.75]])).toEqual([[0.25, 0.75]]);
    expect(videoMarkArea([[[0.25, 0.75]]])).toBe("the point x 25%, y 75% of the canvas");
  });

  it("says in words where and when it is", () => {
    expect(videoMomentTarget(4.24, [drawnStroke(loop(200))])).toBe(
      "4.2 s into the scene, drawn over x 30% to 50%, y 30% to 70% of the canvas",
    );
    expect(videoMomentTarget(4, [])).toBe("4 s into the scene");
    expect(videoMarkBox([])).toBeNull();
  });
});
