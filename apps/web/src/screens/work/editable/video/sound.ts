import {
  evenGain,
  loudnessOf,
  placedSounds,
  soundLevel,
  soundTurns,
  videoSoundLoudness,
  voiceSpans,
  type PlacedSound,
  type SoundSpan,
  type Video,
} from "@polen/shared";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { EditableImageSource } from "../images.tsx";
import { playedTime, type Playback } from "./playback.ts";

const leadSeconds = 0.03;
const maxKeptSounds = 40;

let audio: AudioContext | null = null;
type Decoded = { buffer: AudioBuffer; loudness: number | null };

const decoded = new Map<string, Promise<Decoded | null>>();

function speaker(): AudioContext | null {
  if (typeof AudioContext === "undefined") return null;
  audio ??= new AudioContext();
  return audio;
}

async function decode(context: AudioContext, url: string): Promise<Decoded | null> {
  try {
    const response = await fetch(url, { credentials: "same-origin" });
    if (!response.ok) return null;
    const buffer = await context.decodeAudioData(await response.arrayBuffer());
    const speakers = Math.max(2, buffer.numberOfChannels);
    const channels = Array.from({ length: speakers }, (_, index) =>
      buffer.getChannelData(Math.min(index, buffer.numberOfChannels - 1)),
    );
    return { buffer, loudness: loudnessOf(channels, buffer.sampleRate) };
  } catch {
    return null;
  }
}

function bufferOf(context: AudioContext, url: string): Promise<Decoded | null> {
  const known = decoded.get(url);
  if (known) return known;
  const pending = decode(context, url);
  decoded.set(url, pending);
  void pending.then((sound) => {
    if (!sound) decoded.delete(url);
  });
  const oldest = decoded.size > maxKeptSounds ? decoded.keys().next().value : undefined;
  if (oldest !== undefined) decoded.delete(oldest);
  return pending;
}

export type SoundCue = { delay: number; offset: number; length: number; levels: { after: number; level: number }[] };

export function soundCue(sound: PlacedSound, voices: readonly SoundSpan[], time: number): SoundCue | null {
  const begin = Math.max(time, sound.start);
  const length = sound.start + sound.seconds - begin;
  if (length <= 0.02) return null;
  return {
    delay: begin - time,
    offset: sound.from + begin - sound.start,
    length,
    levels: [begin, ...soundTurns(sound, voices).filter((turn) => turn > begin)].map((turn) => ({
      after: turn - time,
      level: soundLevel(sound, voices, turn),
    })),
  };
}

function playCue(context: AudioContext, buffer: AudioBuffer, cue: SoundCue, even: number): () => void {
  const now = context.currentTime + leadSeconds;
  const source = context.createBufferSource();
  const gain = context.createGain();
  source.buffer = buffer;
  source.connect(gain).connect(context.destination);
  cue.levels.forEach(({ after, level }, index) => {
    if (index === 0) gain.gain.setValueAtTime(level * even, now + after);
    else gain.gain.linearRampToValueAtTime(level * even, now + after);
  });
  source.start(now + cue.delay, cue.offset, cue.length);
  return () => {
    source.stop();
    source.disconnect();
    gain.disconnect();
  };
}

let muted = false;
const listeners = new Set<() => void>();

export function toggleMuted(): void {
  muted = !muted;
  for (const listener of listeners) listener();
}

export function useMuted(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => muted,
    () => false,
  );
}

export function useVideoSound(video: Video, playback: Playback, source: EditableImageSource, silent = false): void {
  const quiet = useMuted() || silent;
  const key = JSON.stringify(placedSounds(video).map((sound) => ({ ...sound, url: source(sound.file) })));
  const sounds = useMemo(() => JSON.parse(key) as (PlacedSound & { url: string })[], [key]);
  const total = video.scenes.reduce((sum, scene) => sum + scene.seconds, 0);
  const { at, running, since, stop } = playback;

  useEffect(() => {
    const context = !quiet && sounds.length > 0 && running ? speaker() : null;
    if (!context) return;
    let playing = true;
    const stops: (() => void)[] = [];
    const voices = voiceSpans(sounds);
    void context.resume();
    const timeNow = () =>
      playedTime(
        { scenes: [{ seconds: total }] },
        { at, running, since, stop, from: at, index: 0, moved: false, touched: true },
        Date.now(),
      );
    for (const sound of sounds) {
      if (sound.start + sound.seconds <= at) continue;
      void bufferOf(context, sound.url).then((found) => {
        const cue = playing && found ? soundCue(sound, voices, timeNow()) : null;
        if (!cue || !found) return;
        stops.push(playCue(context, found.buffer, cue, evenGain(found.loudness, videoSoundLoudness[sound.kind])));
      });
    }
    return () => {
      playing = false;
      for (const end of stops) end();
    };
  }, [sounds, total, at, running, since, stop, quiet]);
}
