import { expect, it } from "vitest";
import {
  VideoFailure,
  evenVolume,
  frameCount,
  joinTimes,
  jumpingJoins,
  loudnessIn,
  momentsWithin,
  readSettings,
  shareFrames,
  sheetSize,
  soundFilter,
  workerCount,
} from "./plan.ts";

it("reads the size and the length of the page and keeps both sides even", () => {
  expect(readSettings({ seconds: 18, width: 1081, height: 1920, sounds: [] })).toEqual({
    seconds: 18,
    width: 1082,
    height: 1920,
    sounds: [],
    joins: [],
  });
});

it("reads where scenes meet, and goes on without them when they make no sense", () => {
  const page = { seconds: 18, width: 1920, height: 1080, sounds: [] };
  expect(readSettings({ ...page, joins: [4, 9.5] }).joins).toEqual([4, 9.5]);
  expect(readSettings({ ...page, joins: [Number.NaN] }).joins).toEqual([]);
});

it("looks at the two frames before a join and the first one after it", () => {
  expect(joinTimes(2, 50)).toEqual([1960, 1980, 2000]);
});

it("finds the joins where the picture changes at once, not the ones that go on moving", () => {
  const frames = (...levels: number[]) => levels.map((level) => new Uint8Array(160 * 160 * 3).fill(level));
  const still = frames(100, 100, 101);
  const jump = frames(100, 101, 140);
  const fast = frames(100, 120, 142);
  expect(jumpingJoins([4, 9.5, 12], Buffer.concat([...still, ...jump, ...fast]))).toEqual([9.5]);
  expect(jumpingJoins([4], new Uint8Array(10))).toEqual([]);
});

it("says what to change when the page has no length or is too big", () => {
  expect(() => readSettings({ seconds: Number.NaN, width: 4000, height: 1080, sounds: [] })).toThrow(VideoFailure);
  expect(() => readSettings({ seconds: Number.NaN, width: 4000, height: 1080, sounds: [] })).toThrow(
    /data-seconds.*data-width/,
  );
});

it("shares every frame once, in order", () => {
  const frames = frameCount(18.4, 30);
  const spans = shareFrames(frames, 3);
  expect(frames).toBe(552);
  expect(spans[0]?.from).toBe(0);
  expect(spans.at(-1)?.to).toBe(552);
  for (const [index, span] of spans.entries()) if (index > 0) expect(span.from).toBe(spans[index - 1]?.to);
});

it("leaves a processor free and does not open browsers for a short video", () => {
  expect(workerCount(1, 900)).toBe(1);
  expect(workerCount(3, 900)).toBe(2);
  expect(workerCount(16, 900)).toBe(4);
  expect(workerCount(16, 30)).toBe(1);
});

it("keeps the moments inside the video, in order and without repeats", () => {
  expect(momentsWithin([5, 0.5, 99, 99, 0.5], 10)).toEqual([0.5, 5, 9.96]);
});

it("places each sound in time and keeps the length of the video", () => {
  const filter = soundFilter(
    [
      { start: 0, from: 2, volume: 0.4, fadeOut: 1, duck: [] },
      { start: 3, from: 0, volume: 1, fadeOut: 0, duck: [] },
    ],
    10,
  );
  expect(filter).toContain("[1:a]atrim=start=2.000:duration=10.000");
  expect(filter).toContain("afade=t=out:st=9.000:d=1.000");
  expect(filter).toContain("adelay=3000:all=1[s1]");
  expect(filter).toContain("amix=inputs=2");
  expect(filter.endsWith("atrim=duration=10.000[sound]")).toBe(true);
});

it("lays the moments out so each one stays readable", () => {
  expect(sheetSize(1, 1920, 1080)).toEqual({ columns: 1, rows: 1, tile: 1280 });
  expect(sheetSize(9, 1920, 1080)).toEqual({ columns: 3, rows: 3, tile: 640 });
  expect(sheetSize(6, 1080, 1920)).toEqual({ columns: 5, rows: 2, tile: 360 });
});

it("plays a sound for its own length and lowers it under the voices", () => {
  const filter = soundFilter(
    [
      { start: 2, from: 0, volume: 0.5, fadeOut: 1, length: 6, duck: [[4, 5.5]] },
      { start: 4, from: 0, volume: 1, fadeOut: 0, duck: [] },
    ],
    10,
  );
  expect(filter).toContain("duration=6.000");
  expect(filter).toContain("clip(min((t-(1.700))/0.3,(3.800-t)/0.3),0,1)");
  expect(filter).toContain("afade=t=out:st=5.000:d=1.000");
  expect(filter.match(/eval=frame/g)).toHaveLength(1);
});

it("evens a sound to the level the page asks for, and leaves it alone when nothing is known", () => {
  const report = "  Integrated loudness:\n    I:         -23.0 LUFS\n    Threshold: -33.4 LUFS\n";
  expect(loudnessIn(report)).toBe(-23);
  expect(loudnessIn("    I:         -70.0 LUFS")).toBeNull();
  expect(loudnessIn("")).toBeNull();
  expect(evenVolume({ volume: 0.5, level: -17 }, -23)).toBeCloseTo(0.998, 2);
  expect(evenVolume({ volume: 0.5, level: -17 }, -50)).toBe(2);
  expect(evenVolume({ volume: 0.5, level: -17 }, null)).toBe(0.5);
  expect(evenVolume({ volume: 0.5 }, -23)).toBe(0.5);
});
