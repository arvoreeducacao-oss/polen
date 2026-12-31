import { describe, expect, it } from "vitest";
import { filmRates, filmShape, filmSpot, nextRate } from "./film-player.ts";
import { reelCount } from "./film.tsx";
import { videoTime } from "./time.ts";
import { rulerMarks, rulerTick } from "./timeline-scale.ts";

describe("a video file on the timeline", () => {
  it("never leaves the video", () => {
    expect(filmSpot(-3, 84)).toBe(0);
    expect(filmSpot(42.12345, 84)).toBe(42.123);
    expect(filmSpot(90, 84)).toBe(84);
  });

  it("goes around every speed and back to the normal one", () => {
    const seen = filmRates.map((_, index) => filmRates.slice(0, index).reduce((rate: number) => nextRate(rate), 1));
    expect(seen).toEqual([...filmRates]);
    expect(nextRate(0.5)).toBe(1);
  });

  it("has no length until the browser knows it", () => {
    expect(filmShape({ duration: 84, videoWidth: 1920, videoHeight: 1080 })).toEqual({
      total: 84,
      width: 1920,
      height: 1080,
    });
    expect(filmShape({ duration: Number.POSITIVE_INFINITY, videoWidth: 0, videoHeight: 0 })).toEqual({
      total: 0,
      width: 16,
      height: 9,
    });
  });

  it("fills the timeline with frames that keep their shape", () => {
    expect(reelCount(1138, { width: 1920, height: 1080 })).toBe(10);
    expect(reelCount(60, { width: 1920, height: 1080 })).toBe(3);
    expect(reelCount(2000, { width: 1080, height: 1920 })).toBe(20);
  });

  it("writes hours, and leaves room between the times of a long video", () => {
    expect(videoTime(84)).toBe("1:24");
    expect(videoTime(3723)).toBe("1:02:03");
    expect(rulerMarks(3600, 0.25)).toEqual([0, 300, 600, 900, 1200, 1500, 1800, 2100, 2400, 2700, 3000, 3300]);
    expect(rulerTick(0.25)).toBe(60);
  });
});
