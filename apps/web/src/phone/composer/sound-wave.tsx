import { useEffect, useRef } from "react";

const bars = 24;
const stepMs = 90;
const quiet = 0.12;

export function loudness(samples: Uint8Array): number {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample - 128));
  return Math.min(1, peak / 64);
}

export function nextLevels(levels: readonly number[], level: number): number[] {
  return [...levels.slice(1), Math.max(quiet, level)];
}

export function SoundWave({ stream }: { stream: MediaStream | null }) {
  const row = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!stream || typeof AudioContext === "undefined") return;
    const context = new AudioContext();
    void context.resume().catch(() => undefined);
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    let levels = Array.from({ length: bars }, () => quiet);
    const timer = window.setInterval(() => {
      analyser.getByteTimeDomainData(samples);
      levels = nextLevels(levels, loudness(samples));
      levels.forEach((level, index) => {
        const bar = row.current?.children[index];
        if (bar instanceof HTMLElement) bar.style.transform = `scaleY(${level})`;
      });
    }, stepMs);
    return () => {
      window.clearInterval(timer);
      void context.close().catch(() => undefined);
    };
  }, [stream]);
  return (
    <span ref={row} className="ph-wave" aria-hidden="true">
      {Array.from({ length: bars }, (_, index) => (
        <i key={index} />
      ))}
    </span>
  );
}
