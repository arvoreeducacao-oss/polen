import { useEffect, useState } from "react";

export const elapsedShowsAfterSeconds = 3;

export function elapsedSeconds(since: number, now: number): number {
  if (!Number.isFinite(since)) return 0;
  return Math.max(0, Math.floor((now - since) / 1000));
}

export function elapsedParts(seconds: number): { minutes: number; seconds: number } {
  return { minutes: Math.floor(seconds / 60), seconds: seconds % 60 };
}

export function useElapsedSeconds(since: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return elapsedSeconds(since, now);
}
