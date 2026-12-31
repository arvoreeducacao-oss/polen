import { describe, expect, it } from "vitest";
import {
  firstMoment,
  moved,
  paused,
  playedTime,
  sceneClock,
  sceneOpened,
  sceneStarted,
  skippedTo,
  soughtTo,
  started,
  untilNextMove,
} from "./playback.ts";
import { videoTime } from "./time.ts";

const video = { scenes: [{ seconds: 2 }, { seconds: 3 }, { seconds: 1 }] };

describe("video playback", () => {
  it("opens on a full picture of the first scene and plays from its start", () => {
    const opened = firstMoment(video);
    expect(opened).toMatchObject({ at: 1.4, from: 0, index: 0, running: false, touched: false });
    expect(started(video, opened, 5_000)).toMatchObject({ at: 0, index: 0, running: true, since: 5_000 });
  });

  it("opens a chosen scene on a full picture and plays from the scene's start", () => {
    const opened = sceneOpened(video, 1);
    expect(opened.index).toBe(1);
    expect(opened.at).toBeCloseTo(4.1);
    expect(started(video, opened, 0)).toMatchObject({ at: 2, index: 1 });
    expect(sceneOpened(video, 9).index).toBe(2);
  });

  it("moves to the next scene with its transition and stops at the end", () => {
    const running = started(video, firstMoment(video), 1_000);
    expect(untilNextMove(video, running, 1_500)).toBe(1_500);
    expect(moved(video, running, 2_000)).toBe(running);
    const second = moved(video, running, 3_001);
    expect(second).toMatchObject({ index: 1, moved: true, running: true });
    const ended = moved(video, { ...second, index: 2 }, 7_050);
    expect(ended).toMatchObject({ index: 2, at: 6, running: false, moved: false });
    expect(started(video, ended, 9_000)).toMatchObject({ at: 0, index: 0 });
  });

  it("plays one scene alone and offers it again from its start", () => {
    const alone = sceneStarted(video, 1, 0);
    expect(alone).toMatchObject({ at: 2, stop: 5, running: true });
    expect(playedTime(video, alone, 60_000)).toBe(5);
    expect(moved(video, alone, 3_001)).toMatchObject({ index: 1, at: 5, from: 2, running: false });
  });

  it("goes on from where it was paused or sought", () => {
    const running = started(video, firstMoment(video), 0);
    const held = paused(video, running, 2_500);
    expect(held).toMatchObject({ at: 2.5, from: 2.5, running: false });
    expect(started(video, soughtTo(video, 4), 0)).toMatchObject({ at: 4, index: 1 });
    expect(soughtTo(video, 99)).toMatchObject({ at: 6, index: 2 });
  });

  it("keeps playing when it skips to another scene while playing", () => {
    const running = started(video, firstMoment(video), 0);
    expect(skippedTo(video, running, 1, 700)).toMatchObject({ at: 2, index: 1, running: true, since: 700 });
    expect(skippedTo(video, paused(video, running, 700), 1, 900)).toMatchObject({ at: 4.1, index: 1, running: false });
  });

  it("gives each scene its own clock on the same timeline", () => {
    const running = { at: 1, running: true, since: 10_000 };
    expect(sceneClock(running, 0)).toEqual({ at: 1_000, running: true, since: 10_000 });
    expect(sceneClock(running, 2)).toEqual({ at: 0, running: true, since: 11_000 });
    expect(sceneClock({ at: 3.4, running: false, since: 0 }, 2)).toEqual({ at: 1_400, running: false, since: 0 });
  });

  it("writes times the way players do", () => {
    expect([0, 9.9, 18.2, 75].map(videoTime)).toEqual(["0:00", "0:09", "0:18", "1:15"]);
  });
});
