import {
  momentAt,
  sceneStarts,
  videoSeconds,
  type HtmlDeckFrameClock,
  type Video,
  type VideoScene,
} from "@polen/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type Timed = { scenes: readonly Pick<VideoScene, "seconds">[] };

export type Playback = {
  at: number;
  running: boolean;
  since: number;
  from: number;
  stop: number | null;
  index: number;
  moved: boolean;
  touched: boolean;
};

const stillPoint = 0.7;
const endMargin = 0.05;

export function sceneStill(scene: Pick<VideoScene, "seconds">): number {
  return Math.round(scene.seconds * stillPoint * 1000) / 1000;
}

function endOf(video: Timed, playback: Pick<Playback, "stop">): number {
  return Math.min(videoSeconds(video), playback.stop ?? Number.POSITIVE_INFINITY);
}

export function playedTime(video: Timed, playback: Playback, now: number): number {
  if (!playback.running) return Math.min(videoSeconds(video), playback.at);
  return Math.min(endOf(video, playback), playback.at + Math.max(0, now - playback.since) / 1000);
}

export function sceneClock(playback: Pick<Playback, "at" | "running" | "since">, start: number): HtmlDeckFrameClock {
  const ahead = Math.round((start - playback.at) * 1000);
  if (playback.running && ahead > 0) return { at: 0, running: true, since: playback.since + ahead };
  return { at: Math.max(0, -ahead), running: playback.running, since: playback.since };
}

export function sceneOpened(video: Timed, index: number): Playback {
  const at = Math.max(0, Math.min(video.scenes.length - 1, index));
  const start = sceneStarts(video)[at] ?? 0;
  const scene = video.scenes[at];
  return {
    at: start + (scene ? sceneStill(scene) : 0),
    running: false,
    since: 0,
    from: start,
    stop: null,
    index: at,
    moved: false,
    touched: true,
  };
}

export function firstMoment(video: Timed): Playback {
  return { ...sceneOpened(video, 0), touched: false };
}

export function soughtTo(video: Timed, time: number): Playback {
  const at = Math.max(0, Math.min(videoSeconds(video), time));
  return {
    at,
    running: false,
    since: 0,
    from: at,
    stop: null,
    index: momentAt(video, at).index,
    moved: false,
    touched: true,
  };
}

export function started(video: Timed, playback: Playback, now: number): Playback {
  const from = playback.from >= videoSeconds(video) - endMargin ? 0 : playback.from;
  return {
    at: from,
    running: true,
    since: now,
    from,
    stop: null,
    index: momentAt(video, from).index,
    moved: false,
    touched: true,
  };
}

export function sceneStarted(video: Timed, index: number, now: number): Playback {
  const opened = sceneOpened(video, index);
  const length = video.scenes[opened.index]?.seconds ?? 0;
  return { ...opened, at: opened.from, running: true, since: now, stop: opened.from + length };
}

export function skippedTo(video: Timed, playback: Playback, index: number, now: number): Playback {
  const opened = sceneOpened(video, index);
  return playback.running ? started(video, opened, now) : opened;
}

export function paused(video: Timed, playback: Playback, now: number): Playback {
  if (!playback.running) return playback;
  const at = playedTime(video, playback, now);
  return { ...playback, at, running: false, since: 0, from: at, stop: null, moved: false };
}

export function moved(video: Timed, playback: Playback, now: number): Playback {
  if (!playback.running) return playback;
  const time = playedTime(video, playback, now);
  if (time >= endOf(video, playback) - 0.001) {
    const back = playback.stop === null ? time : playback.from;
    return { ...paused(video, playback, now), index: playback.index, from: back };
  }
  const { index } = momentAt(video, time);
  return index === playback.index ? playback : { ...playback, index, moved: true };
}

export function untilNextMove(video: Timed, playback: Playback, now: number): number {
  const start = sceneStarts(video)[playback.index] ?? 0;
  const length = video.scenes[playback.index]?.seconds ?? 0;
  const next = Math.min(endOf(video, playback), start + length);
  return Math.max(0, Math.ceil((next - playedTime(video, playback, now)) * 1000));
}

export type Player = {
  playback: Playback;
  index: number;
  total: number;
  clock: HtmlDeckFrameClock;
  time: () => number;
  open: (index: number) => void;
  skip: (index: number) => void;
  seek: (time: number) => void;
  playScene: (index: number) => void;
  play: () => void;
  pause: () => void;
  toggle: () => void;
};

export type PlayerClock = Pick<Player, "time" | "seek" | "total"> & { playback: Pick<Playback, "running"> };

export function useVideoPlayer(video: Video, initial?: () => Playback): Player {
  const [playback, setPlayback] = useState<Playback>(() => initial?.() ?? firstMoment(video));
  const [tick, setTick] = useState(0);
  const now = useRef(video);
  now.current = video;
  const index = Math.min(playback.index, video.scenes.length - 1);
  const start = sceneStarts(video)[index] ?? 0;
  const total = videoSeconds(video);

  useEffect(() => {
    if (!playback.running) return;
    const timer = setTimeout(
      () => {
        setPlayback((current) => moved(now.current, current, Date.now()));
        setTick((value) => value + 1);
      },
      untilNextMove(video, playback, Date.now()) + 1,
    );
    return () => clearTimeout(timer);
  }, [video, playback, tick]);

  const { at, running, since } = playback;
  const clock = useMemo(() => sceneClock({ at, running, since }, start), [at, running, since, start]);
  const latest = useRef(playback);
  latest.current = playback;
  const time = useCallback(
    () => (latest.current.touched ? playedTime(now.current, latest.current, Date.now()) : 0),
    [],
  );
  const open = useCallback((scene: number) => setPlayback(sceneOpened(now.current, scene)), []);
  const skip = useCallback(
    (scene: number) => setPlayback((current) => skippedTo(now.current, current, scene, Date.now())),
    [],
  );
  const seek = useCallback((to: number) => setPlayback(soughtTo(now.current, to)), []);
  const playScene = useCallback((scene: number) => setPlayback(sceneStarted(now.current, scene, Date.now())), []);
  const play = useCallback(() => setPlayback((current) => started(now.current, current, Date.now())), []);
  const pause = useCallback(() => setPlayback((current) => paused(now.current, current, Date.now())), []);
  const toggle = useCallback(
    () =>
      setPlayback((current) =>
        current.running ? paused(now.current, current, Date.now()) : started(now.current, current, Date.now()),
      ),
    [],
  );
  return { playback, index, total, clock, time, open, skip, seek, playScene, play, pause, toggle };
}

export function useFrames(running: boolean, onFrame: () => void): void {
  const call = useRef(onFrame);
  call.current = onFrame;
  useEffect(() => {
    call.current();
    if (!running) return;
    let frame = requestAnimationFrame(function step() {
      call.current();
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  });
}
