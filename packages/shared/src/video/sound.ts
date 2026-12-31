import { z } from "zod";
import { polenFileIdPattern } from "../file-links.ts";

export const videoSoundKinds = ["voice", "music", "effect"] as const;
export const VideoSoundKind = z.enum(videoSoundKinds);
export type VideoSoundKind = z.infer<typeof VideoSoundKind>;

export const videoSoundLimits = {
  list: 20,
  total: 60,
  label: 500,
  at: 180,
  fileSeconds: 3_600,
  volume: 2,
  fadeOut: 10,
} as const;

export const videoSoundVolume: Record<VideoSoundKind, number> = { voice: 1, music: 0.5, effect: 0.6 };

export const videoSoundLoudness: Record<VideoSoundKind, number> = { voice: -17, music: -15, effect: -17 };

export const VideoSound = z.object({
  id: z.string().min(1).max(64),
  file: z.string().regex(polenFileIdPattern),
  kind: VideoSoundKind,
  at: z.number().min(0).max(videoSoundLimits.at),
  seconds: z.number().positive().max(videoSoundLimits.fileSeconds),
  from: z.number().min(0).max(videoSoundLimits.fileSeconds).default(0),
  volume: z.number().min(0).max(videoSoundLimits.volume),
  fadeOut: z.number().min(0).max(videoSoundLimits.fadeOut).default(0),
  label: z.string().max(videoSoundLimits.label).default(""),
});
export type VideoSound = z.infer<typeof VideoSound>;

export const VideoSounds = z.array(VideoSound).max(videoSoundLimits.list);

export const VideoSoundInput = z.object({
  file: z.string().trim().min(1).max(100).describe("The file id create_sound gave you."),
  kind: VideoSoundKind.describe(
    "voice: someone speaks, and the music lowers by itself under it. music: plays under the voices. effect: a short sound.",
  ),
  at: z
    .number()
    .min(0)
    .max(videoSoundLimits.at)
    .optional()
    .describe(
      "When it starts, in seconds from the start of its scene, or of the video for a sound of the whole video.",
    ),
  seconds: z
    .number()
    .positive()
    .max(videoSoundLimits.fileSeconds)
    .optional()
    .describe("How much of the file plays. Leave it out to play it to its end, or to the end of the video."),
  from: z.number().min(0).max(videoSoundLimits.fileSeconds).optional().describe("Seconds of the file to skip."),
  volume: z
    .number()
    .min(0)
    .max(videoSoundLimits.volume)
    .optional()
    .describe(
      "1 is as loud as a clear voice, whatever the volume of the file. When left out: voice 1, music 0.5, effect 0.6.",
    ),
  fade_out: z.number().min(0).max(videoSoundLimits.fadeOut).optional().describe("Seconds it takes to fade at its end."),
  label: z
    .string()
    .trim()
    .max(videoSoundLimits.label)
    .optional()
    .describe("voice: the words it says. Others: a few words for it, in the person's language."),
});
export type VideoSoundInput = z.infer<typeof VideoSoundInput>;

export type VideoSoundFile = { file: string; seconds: number };

export class VideoSoundError extends Error {
  override name = "VideoSoundError";
}

const milliseconds = (value: number) => Math.round(value * 1000) / 1000;

export function videoSoundFrom(input: VideoSoundInput, found: VideoSoundFile, id: string): VideoSound {
  const from = input.from ?? 0;
  const left = milliseconds(found.seconds - from);
  if (left <= 0) throw new VideoSoundError(`The sound ${input.file} has ${found.seconds} seconds, and from skips all.`);
  return {
    id,
    file: found.file,
    kind: input.kind,
    at: input.at ?? 0,
    seconds: Math.min(left, input.seconds ?? left),
    from,
    volume: input.volume ?? videoSoundVolume[input.kind],
    fadeOut: input.fade_out ?? (input.kind === "music" ? 1.5 : 0),
    label: input.label ?? "",
  };
}

type Sounding = {
  scenes: readonly { seconds: number; sounds?: readonly VideoSound[] | undefined }[];
  sounds?: readonly VideoSound[] | undefined;
};

export type PlacedSound = VideoSound & { scene: number | null; start: number; cut: number };

export function videoSoundList(video: Sounding): VideoSound[] {
  return [...video.scenes.flatMap((scene) => scene.sounds ?? []), ...(video.sounds ?? [])];
}

export function videoSoundIds(video: Sounding): string[] {
  return [...new Set(videoSoundList(video).map((sound) => sound.file))];
}

export function placedSounds(video: Sounding): PlacedSound[] {
  const total = milliseconds(video.scenes.reduce((sum, scene) => sum + scene.seconds, 0));
  const place = (sound: VideoSound, scene: number | null, sceneStart: number): PlacedSound[] => {
    const start = milliseconds(sceneStart + sound.at);
    const seconds = milliseconds(Math.min(sound.seconds, total - start));
    return seconds > 0 ? [{ ...sound, scene, start, seconds, cut: milliseconds(sound.seconds - seconds) }] : [];
  };
  let at = 0;
  const placed = video.scenes.flatMap((scene, index) => {
    const start = at;
    at += scene.seconds;
    return (scene.sounds ?? []).flatMap((sound) => place(sound, index, start));
  });
  return [...placed, ...(video.sounds ?? []).flatMap((sound) => place(sound, null, 0))].sort(
    (a, b) => a.start - b.start,
  );
}

export const videoDuck = { level: 0.4, ramp: 0.3, bridge: 1 } as const;

export type SoundSpan = { from: number; to: number };

export function voiceSpans(sounds: readonly PlacedSound[]): SoundSpan[] {
  const spans: SoundSpan[] = [];
  for (const { kind, start, seconds } of sounds) {
    if (kind !== "voice") continue;
    const last = spans.at(-1);
    const to = milliseconds(start + seconds);
    if (last && start - last.to <= videoDuck.bridge) last.to = Math.max(last.to, to);
    else spans.push({ from: start, to });
  }
  return spans;
}

export function soundLevel(sound: PlacedSound, voices: readonly SoundSpan[], time: number): number {
  const { ramp, level } = videoDuck;
  const under =
    sound.kind === "music"
      ? Math.max(
          0,
          ...voices.map(({ from, to }) => Math.min(1, (time - from + ramp) / ramp, (to + ramp - time) / ramp)),
        )
      : 0;
  const end = sound.start + sound.seconds;
  const fade = sound.fadeOut > 0 ? Math.max(0, Math.min(1, (end - time) / Math.min(sound.fadeOut, sound.seconds))) : 1;
  return sound.volume * (1 - (1 - level) * under) * fade;
}

export function soundTurns(sound: PlacedSound, voices: readonly SoundSpan[]): number[] {
  const { ramp } = videoDuck;
  const end = sound.start + sound.seconds;
  const ducks = sound.kind === "music" ? voices.flatMap(({ from, to }) => [from - ramp, from, to, to + ramp]) : [];
  const fade = sound.fadeOut > 0 ? [end - Math.min(sound.fadeOut, sound.seconds)] : [];
  return [...new Set([...ducks, ...fade, end])]
    .filter((time) => time > sound.start && time <= end)
    .sort((a, b) => a - b);
}

const blockSeconds = 0.4;
const quietBlock = 10 ** (-60 / 10);
const mostGain = 4;

export function loudnessOf(channels: readonly Float32Array[], rate: number): number | null {
  const length = channels[0]?.length ?? 0;
  const size = Math.max(1, Math.round(blockSeconds * rate));
  const blocks: number[] = [];
  for (let from = 0; from + size <= length; from += size) {
    let power = 0;
    for (const samples of channels) {
      let sum = 0;
      for (let at = from; at < from + size; at += 1) sum += (samples[at] ?? 0) ** 2;
      power += sum / size;
    }
    if (power > quietBlock) blocks.push(power);
  }
  const mean = (list: readonly number[]) => list.reduce((sum, value) => sum + value, 0) / list.length;
  const heard = blocks.filter((power) => power > mean(blocks) / 10);
  return heard.length > 0 ? 10 * Math.log10(mean(heard)) - 0.7 : null;
}

export function evenGain(loudness: number | null, wanted: number): number {
  if (loudness === null) return 1;
  return Math.min(mostGain, Math.max(1 / mostGain, 10 ** ((wanted - loudness) / 20)));
}

export function videoSoundProblems(video: Sounding): string[] {
  const placed = placedSounds(video);
  const total = milliseconds(video.scenes.reduce((sum, scene) => sum + scene.seconds, 0));
  const name = (sound: VideoSound) => (sound.label ? JSON.stringify(sound.label.slice(0, 60)) : sound.file);
  const problems = placed
    .filter((sound) => sound.kind === "voice" && sound.cut > 0.05)
    .map((sound) => `The voice ${name(sound)} is cut ${sound.cut.toFixed(1)} s before its end, where the video ends.`);
  const voices = placed.filter((sound) => sound.kind === "voice");
  voices.forEach((voice, index) => {
    const next = voices[index + 1];
    const end = voice.start + voice.seconds;
    if (next && end - next.start > 0.05) {
      problems.push(
        `At ${next.start.toFixed(1)} s the voice ${name(next)} starts before ${name(voice)} ends, at ${end.toFixed(1)} s.`,
      );
    }
  });
  if (placed.length < videoSoundList(video).length)
    problems.push(`A sound starts after the video ends, at ${total} s.`);
  return problems;
}
