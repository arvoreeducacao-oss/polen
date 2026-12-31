import { useEffect, useState } from "react";

const twoDigits = (value: number) => String(value).padStart(2, "0");

export function callTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = twoDigits(seconds % 60);
  return hours > 0 ? `${hours}:${twoDigits(minutes)}:${rest}` : `${minutes}:${rest}`;
}

export function CallClock({ from, until }: { from: number; until?: number }) {
  const [at, setAt] = useState(() => Date.now());
  useEffect(() => {
    if (until !== undefined) return;
    const timer = window.setInterval(() => setAt(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [until]);
  return <span className="num">{callTime((until ?? at) - from)}</span>;
}
