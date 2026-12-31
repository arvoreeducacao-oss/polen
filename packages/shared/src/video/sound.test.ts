import { expect, it } from "vitest";
import { applyVideoOperations, buildVideo, videoModelView } from "./edit.ts";
import {
  evenGain,
  loudnessOf,
  placedSounds,
  soundLevel,
  soundTurns,
  videoSoundFrom,
  videoSoundProblems,
  voiceSpans,
  type VideoSoundInput,
} from "./sound.ts";
import { renameVideoFiles, videoFileIds, videoPictureIds } from "./video.ts";

const voice = "file_00000000000voice";
const music = "file_00000000000music";
const lengths: Record<string, number> = { [voice]: 2, [music]: 60 };
const input = (kind: VideoSoundInput["kind"], file: string, more: Partial<VideoSoundInput> = {}) =>
  videoSoundFrom({ kind, file, ...more }, { file, seconds: lengths[file] ?? 1 }, `${kind}-${more.at ?? 0}`);

const film = buildVideo({
  css: "",
  scenes: [
    { name: "one", seconds: 4, html: "<p>1</p>" },
    { name: "two", seconds: 6, html: "<p>2</p>", sounds: [input("voice", voice, { at: 1, label: "Orders doubled" })] },
  ],
  sounds: [input("music", music)],
});

const change = (video: typeof film, operations: Parameters<typeof applyVideoOperations>[1]) =>
  applyVideoOperations(
    video,
    operations,
    async (text) => text,
    () => `id-${Math.random()}`,
    async () => Promise.reject(new Error("no data")),
    async (file) => ({ file, seconds: lengths[file] ?? 1 }),
  );

it("keeps a voice with its scene, and cuts the music where the video ends", async () => {
  expect(placedSounds(film).map(({ kind, start, seconds }) => [kind, start, seconds])).toEqual([
    ["music", 0, 10],
    ["voice", 5, 2],
  ]);
  const moved = await change(film, [{ op: "move_scene", index: 2, to: 1 }]);
  expect(placedSounds(moved).find(({ kind }) => kind === "voice")?.start).toBe(1);
  const silent = await change(film, [
    { op: "delete_scene", index: 2 },
    { op: "set_sounds", sounds: [] },
  ]);
  expect(placedSounds(silent)).toEqual([]);
  expect(videoModelView(silent)).toContain("Nothing is heard");
});

it("lowers the music under the voice and brings it back", () => {
  const placed = placedSounds(film);
  const spans = voiceSpans(placed);
  expect(spans).toEqual([{ from: 5, to: 7 }]);
  const [track] = placed;
  if (!track) throw new Error("no music");
  const heard = (time: number) => Math.round(soundLevel(track, spans, time) * 100) / 100;
  expect([1, 4.7, 5, 6, 7, 7.3, 8.5, 10].map(heard)).toEqual([0.5, 0.5, 0.2, 0.2, 0.2, 0.5, 0.5, 0]);
  expect(soundTurns(track, spans).map((time) => Math.round(time * 10) / 10)).toEqual([4.7, 5, 7, 7.3, 8.5, 10]);
});

it("says where a voice is cut or steps on another", async () => {
  const crowded = await change(film, [
    {
      op: "set_sounds",
      index: 2,
      sounds: [
        { kind: "voice", file: voice, at: 1, label: "First" },
        { kind: "voice", file: voice, at: 2, label: "Second" },
        { kind: "voice", file: voice, at: 5, label: "Third" },
      ],
    },
  ]);
  expect(videoSoundProblems(crowded)).toEqual([
    'The voice "Third" is cut 1.0 s before its end, where the video ends.',
    'At 6.0 s the voice "Second" starts before "First" ends, at 7.0 s.',
  ]);
  expect(videoSoundProblems(film)).toEqual([]);
});

it("counts sounds among the files of the video, apart from its pictures", () => {
  expect(videoFileIds(film)).toEqual([voice, music]);
  expect(videoPictureIds(film)).toEqual([]);
  const copied = "file_00000000000other";
  expect(videoFileIds(renameVideoFiles(film, new Map([[voice, copied]])))).toEqual([copied, music]);
});

it("measures how loud a file is and turns it to the wanted level, within a limit", () => {
  const rate = 8_000;
  const tone = (level: number, seconds: number) =>
    Float32Array.from({ length: rate * seconds }, (_, at) => level * Math.sin((2 * Math.PI * 440 * at) / rate));
  const loud = tone(0.5, 2);
  const measured = loudnessOf([loud, loud], rate) ?? 0;
  expect(measured).toBeCloseTo(-6.7, 1);
  expect(loudnessOf([tone(0.05, 2), tone(0.05, 2)], rate)).toBeCloseTo(measured - 20, 1);
  const spoken = new Float32Array(rate * 6);
  spoken.set(loud, rate * 2);
  expect(loudnessOf([spoken, spoken], rate)).toBeCloseTo(measured, 1);
  expect(loudnessOf([new Float32Array(rate * 2)], rate)).toBeNull();
  expect(evenGain(measured, measured - 6)).toBeCloseTo(0.5, 2);
  expect(evenGain(-60, -17)).toBe(4);
  expect(evenGain(null, -17)).toBe(1);
});
