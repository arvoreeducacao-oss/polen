import { z } from "zod";

export const maxSeconds = 180;
export const maxMoments = 9;
export const defaultFps = 30;

const even = (value: number) => Math.round(value / 2) * 2;

const Sound = z.object({
  source: z.string(),
  start: z.number().min(0).max(maxSeconds),
  from: z.number().min(0).max(36_000),
  volume: z.number().min(0).max(4),
  fadeOut: z.number().min(0).max(30),
  length: z.number().positive().max(36_000).optional(),
  level: z.number().min(-60).max(0).optional(),
  duck: z
    .array(z.tuple([z.number(), z.number()]))
    .max(60)
    .default([]),
});
export type Sound = z.infer<typeof Sound>;

export const PageSettings = z.object({
  seconds: z.number().min(0.5).max(maxSeconds),
  width: z.number().min(120).max(1920).transform(even),
  height: z.number().min(120).max(1920).transform(even),
  sounds: z.array(Sound).max(60),
  joins: z.array(z.number().positive().max(maxSeconds)).max(60).catch([]).default([]),
});
export type PageSettings = z.infer<typeof PageSettings>;

const settingHelp: Record<string, string> = {
  seconds: `put data-seconds on the <html> element with the length of the video, from 0.5 to ${maxSeconds}`,
  width: "data-width on the <html> element goes from 120 to 1920",
  height: "data-height on the <html> element goes from 120 to 1920",
  sounds:
    "each <audio> takes data-start, data-from, data-volume from 0 to 4, data-fade-out and data-length, in seconds",
};

export function readSettings(value: unknown): PageSettings {
  const parsed = PageSettings.safeParse(value);
  if (parsed.success) return parsed.data;
  const wrong = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? "seconds")))];
  throw new VideoFailure(wrong.map((name) => settingHelp[name] ?? name).join("; "));
}

export class VideoFailure extends Error {}

export function frameCount(seconds: number, fps: number): number {
  return Math.max(1, Math.round(seconds * fps));
}

export type FrameSpan = { from: number; to: number };

export function shareFrames(frames: number, workers: number): FrameSpan[] {
  const parts = Math.max(1, Math.min(workers, frames));
  return Array.from({ length: parts }, (_, index) => ({
    from: Math.floor((frames * index) / parts),
    to: Math.floor((frames * (index + 1)) / parts),
  }));
}

export function workerCount(cores: number, frames: number): number {
  return Math.max(1, Math.min(4, cores - 1, Math.ceil(frames / 45)));
}

export function momentsWithin(moments: number[], seconds: number): number[] {
  const last = Math.max(0, seconds - 0.04);
  return [...new Set(moments.map((moment) => Math.min(Math.max(0, moment), last)))].sort((a, b) => a - b);
}

const joinSize = { width: 160, height: 160, channels: 3 } as const;
const joinBytes = joinSize.width * joinSize.height * joinSize.channels;
export const joinScale = `scale=${joinSize.width}:${joinSize.height}`;
export const joinFrames = 3;
const jumpLimit = { change: 3, timesFaster: 3 } as const;

export function joinTimes(join: number, fps: number): number[] {
  const step = 1000 / fps;
  return [join * 1000 - step * 2, join * 1000 - step, join * 1000].map((time) => Math.max(0, time));
}

function change(one: Uint8Array, other: Uint8Array): number {
  let sum = 0;
  for (let at = 0; at < one.length; at += 1) sum += Math.abs((one[at] ?? 0) - (other[at] ?? 0));
  return sum / Math.max(1, one.length);
}

export function jumpingJoins(joins: readonly number[], pixels: Uint8Array): number[] {
  const frame = (at: number) => pixels.subarray(at * joinBytes, (at + 1) * joinBytes);
  return joins.filter((_, index) => {
    const at = index * joinFrames;
    if (pixels.length < (at + joinFrames) * joinBytes) return false;
    const before = change(frame(at), frame(at + 1));
    const across = change(frame(at + 1), frame(at + 2));
    return across > jumpLimit.change && across > before * jumpLimit.timesFaster;
  });
}

const seconds = (value: number) => value.toFixed(3);

const mostGain = 4;

export function loudnessIn(report: string): number | null {
  const found = [...report.matchAll(/\bI:\s*(-?[\d.]+) LUFS/g)].at(-1)?.[1];
  const loudness = found === undefined ? Number.NaN : Number(found);
  return loudness > -60 ? loudness : null;
}

export function evenVolume(sound: Pick<Sound, "volume" | "level">, loudness: number | null): number {
  if (sound.level === undefined || loudness === null) return sound.volume;
  return sound.volume * Math.min(mostGain, Math.max(1 / mostGain, 10 ** ((sound.level - loudness) / 20)));
}

const duckLevel = 0.4;
const duckRamp = 0.3;

function duckSteps({ duck, start }: Pick<Sound, "duck" | "start">): string[] {
  if (duck.length === 0) return [];
  const under = duck.map(([from, to]) => {
    const [first, last] = [from - start - duckRamp, to - start + duckRamp].map(seconds);
    return `clip(min((t-(${first}))/${duckRamp},(${last}-t)/${duckRamp}),0,1)`;
  });
  return ["asetnsamples=n=480", `volume=eval=frame:volume='1-${1 - duckLevel}*min(1,${under.join("+")})'`];
}

export function soundFilter(sounds: Omit<Sound, "source">[], total: number): string {
  const heard = sounds.map((sound, index) => {
    const room = Math.max(0.05, Math.min(total - sound.start, sound.length ?? Number.POSITIVE_INFINITY));
    const steps = [
      `atrim=start=${seconds(sound.from)}:duration=${seconds(room)}`,
      "asetpts=PTS-STARTPTS",
      "aresample=48000",
      "aformat=channel_layouts=stereo",
      `volume=${seconds(sound.volume)}`,
      ...duckSteps(sound),
      ...(sound.fadeOut > 0
        ? [`afade=t=out:st=${seconds(Math.max(0, room - sound.fadeOut))}:d=${seconds(sound.fadeOut)}`]
        : []),
      `adelay=${Math.round(sound.start * 1000)}:all=1`,
    ];
    return `[${index + 1}:a]${steps.join(",")}[s${index}]`;
  });
  const names = sounds.map((_, index) => `[s${index}]`).join("");
  return `${heard.join(";")};${names}amix=inputs=${sounds.length}:normalize=0,alimiter=limit=0.97,apad,atrim=duration=${seconds(total)}[sound]`;
}

export function sheetSize(
  moments: number,
  width: number,
  height: number,
): { columns: number; rows: number; tile: number } {
  const upright = height > width;
  const columns = Math.min(moments, moments === 4 && !upright ? 2 : upright ? 5 : 3);
  const tile = moments === 1 ? Math.min(width, 1280) : upright ? 360 : 640;
  return { columns, rows: Math.ceil(moments / columns), tile: even(tile) };
}
