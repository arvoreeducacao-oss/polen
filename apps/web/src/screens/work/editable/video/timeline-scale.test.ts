import { describe, expect, it } from "vitest";
import { apart, frameTimes, rulerMarks, rulerTick, timelineScale } from "./timeline-scale.ts";

const landscape = 16 / 9;

describe("timelineScale", () => {
  it("fits the whole video in the room there is", () => {
    const scale = timelineScale({ room: 640, lengths: [4, 6, 6], ratio: landscape, zoom: 1 });
    expect(scale).toMatchObject({ perSecond: 40, width: 640, zoom: 1 });
  });

  it("grows past the room before a clip gets too small to press", () => {
    const scale = timelineScale({ room: 640, lengths: [1, 60], ratio: landscape, zoom: 1 });
    expect(scale.perSecond).toBe(44);
    expect(scale.width).toBe(44 * 61);
  });

  it("stops the zoom where a clip would need more frames than one strip draws", () => {
    const scale = timelineScale({ room: 640, lengths: [4, 6, 6], ratio: 9 / 16, zoom: 99 });
    expect(scale.zoom).toBe(scale.mostZoom);
    expect(6 * scale.perSecond).toBeLessThanOrEqual(32 * 36 + 0.01);
    expect(timelineScale({ room: 640, lengths: [4], ratio: landscape, zoom: 0.2 }).zoom).toBe(1);
  });
});

describe("the ruler", () => {
  it("writes a time only where it has room", () => {
    expect(rulerMarks(16, 40)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    expect(rulerMarks(16, 120)).toHaveLength(16);
    expect(rulerMarks(120, 5)).toEqual([0, 15, 30, 45, 60, 75, 90, 105]);
    expect(rulerTick(40)).toBe(0.5);
    expect(rulerTick(5)).toBe(3);
  });
});

describe("frameTimes", () => {
  it("fills a clip with moments of the scene, each under its own place", () => {
    const times = frameTimes(6, 240, landscape);
    expect(times).toEqual([1.42, 4.27, 6]);
    expect(frameTimes(2, 80, landscape)).toEqual([1.42]);
    expect(frameTimes(60, 9000, 9 / 16)).toHaveLength(32);
  });
});

describe("apart", () => {
  it("leaves alone what already has room", () => {
    expect(apart([10, 90, 50], 26, 300)).toEqual([10, 90, 50]);
  });

  it("opens room between comments on the same moment, in the order they came", () => {
    expect(apart([100, 100, 100], 26, 300)).toEqual([100, 126, 152]);
  });

  it("pushes back from the end of the video", () => {
    expect(apart([295, 300, 40], 26, 300)).toEqual([274, 300, 40]);
  });

  it("squeezes evenly when there are more comments than room", () => {
    expect(apart([0, 0, 0, 0, 0], 26, 40)).toEqual([0, 10, 20, 30, 40]);
  });
});
