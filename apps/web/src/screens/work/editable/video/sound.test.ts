import { expect, it } from "vitest";
import { placedSounds, voiceSpans, type VideoSound } from "@polen/shared";
import { soundCue } from "./sound.ts";

const sound = (kind: VideoSound["kind"], at: number, seconds: number, more: Partial<VideoSound> = {}): VideoSound => ({
  id: `${kind}-${at}`,
  file: "file_0123456789abcdef",
  kind,
  at,
  seconds,
  from: 0,
  volume: 1,
  fadeOut: 0,
  label: "",
  ...more,
});
const placed = placedSounds({
  scenes: [{ seconds: 10 }],
  sounds: [sound("music", 0, 10, { from: 3 }), sound("voice", 4, 2)],
});
const voices = voiceSpans(placed);
const [music, voice] = placed;

it("waits for a sound that comes later, and enters the middle of one already playing", () => {
  if (!music || !voice) throw new Error("no sounds");
  expect(soundCue(voice, voices, 1)).toMatchObject({ delay: 3, offset: 0, length: 2 });
  expect(soundCue(voice, voices, 5)).toMatchObject({ delay: 0, offset: 1, length: 1 });
  expect(soundCue(voice, voices, 7)).toBeNull();
  const cue = soundCue(music, voices, 5);
  expect(cue).toMatchObject({ delay: 0, offset: 8, length: 5 });
  expect(cue?.levels[0]).toEqual({ after: 0, level: 0.4 });
  expect(cue?.levels.at(-1)?.level).toBe(1);
});
