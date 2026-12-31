import { useCallback, useMemo, useRef, useState, type RefObject } from "react";
import type { PlayerClock } from "./playback.ts";

const sameSpot = 0.02;

export const filmRates = [1, 1.25, 1.5, 2, 0.5] as const;

export function filmSpot(time: number, total: number): number {
  return Math.round(Math.max(0, Math.min(total, time)) * 1000) / 1000;
}

export function nextRate(rate: number): number {
  const at = filmRates.findIndex((candidate) => candidate === rate);
  return filmRates[(at + 1) % filmRates.length] ?? 1;
}

export type FilmShape = { total: number; width: number; height: number };

export function filmShape(video: Pick<HTMLVideoElement, "duration" | "videoWidth" | "videoHeight">): FilmShape {
  return {
    total: Number.isFinite(video.duration) ? filmSpot(video.duration, video.duration) : 0,
    width: video.videoWidth || 16,
    height: video.videoHeight || 9,
  };
}

export type FilmPlayer = PlayerClock & {
  at: number;
  shape: FilmShape | null;
  pause: () => void;
  toggle: () => void;
  heard: {
    onLoadedMetadata: () => void;
    onDurationChange: () => void;
    onPlay: () => void;
    onPause: () => void;
    onTimeUpdate: () => void;
  };
};

export function useFilmPlayer(node: RefObject<HTMLVideoElement | null>): FilmPlayer {
  const [running, setRunning] = useState(false);
  const [at, setAt] = useState(0);
  const [shape, setShape] = useState<FilmShape | null>(null);
  const spot = useRef(0);

  const settle = useCallback((time: number) => {
    spot.current = time;
    setAt(time);
  }, []);

  const time = useCallback(() => {
    const video = node.current;
    return video && !video.paused ? video.currentTime : spot.current;
  }, [node]);

  const seek = useCallback(
    (to: number) => {
      const video = node.current;
      if (!video) return;
      const next = filmSpot(to, Number.isFinite(video.duration) ? video.duration : to);
      video.pause();
      video.currentTime = next;
      settle(next);
    },
    [node, settle],
  );

  const pause = useCallback(() => node.current?.pause(), [node]);

  const toggle = useCallback(() => {
    const video = node.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  }, [node]);

  const heard = useMemo(() => {
    const read = () => {
      if (node.current) setShape(filmShape(node.current));
    };
    const follow = () => {
      const video = node.current;
      if (video && Math.abs(video.currentTime - spot.current) > sameSpot) {
        settle(filmSpot(video.currentTime, video.currentTime));
      }
    };
    return {
      onLoadedMetadata: read,
      onDurationChange: read,
      onPlay: () => setRunning(true),
      onPause: () => {
        setRunning(false);
        follow();
      },
      onTimeUpdate: follow,
    };
  }, [node, settle]);

  return { playback: { running }, total: shape?.total ?? 0, time, seek, at, shape, pause, toggle, heard };
}
