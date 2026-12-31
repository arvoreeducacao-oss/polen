import { useCallback, useEffect, useRef, useState } from "react";

const settleMs = 200;
const pressCountsMs = 600;

export function closesAtOnce({ pressedAt, now }: { pressedAt: number | null; now: number }): boolean {
  return pressedAt === null || now - pressedAt > pressCountsMs;
}

export function useWriting(): { writing: boolean; onPress: () => void; onFocus: () => void; onBlur: () => void } {
  const [writing, setWriting] = useState(false);
  const timer = useRef<number | null>(null);
  const pressedAt = useRef<number | null>(null);
  const stop = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => stop, [stop]);
  return {
    writing,
    onPress: useCallback(() => {
      pressedAt.current = performance.now();
    }, []),
    onFocus: useCallback(() => {
      stop();
      setWriting(true);
    }, [stop]),
    onBlur: useCallback(() => {
      stop();
      if (closesAtOnce({ pressedAt: pressedAt.current, now: performance.now() })) setWriting(false);
      else timer.current = window.setTimeout(() => setWriting(false), settleMs);
    }, [stop]),
  };
}
