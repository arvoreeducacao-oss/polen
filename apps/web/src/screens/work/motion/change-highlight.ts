import { useEffect, useState, useSyncExternalStore } from "react";

export const changeHoldMs = 2400;
export const changeFadeMs = 1600;

export type ChangePhase = "on" | "fading";

export type PolenChange = { version: number; at: number };

const changes = new Map<string, PolenChange>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notePolenChange(artifactId: string, version: number, at = Date.now()): void {
  changes.set(artifactId, { version, at });
  emit();
}

export function forgetPolenChange(artifactId: string): void {
  if (changes.delete(artifactId)) emit();
}

export function polenChangeFor(artifactId: string): PolenChange | null {
  return changes.get(artifactId) ?? null;
}

export function changePhaseAt(change: PolenChange | null, version: number, now: number): ChangePhase | null {
  if (!change || change.version !== version) return null;
  const elapsed = now - change.at;
  if (elapsed < 0 || elapsed >= changeHoldMs + changeFadeMs) return null;
  return elapsed < changeHoldMs ? "on" : "fading";
}

export function usePolenChangePhase(artifactId: string, version: number): ChangePhase | null {
  const read = () => polenChangeFor(artifactId);
  const change = useSyncExternalStore(subscribe, read, read);
  const [, setTick] = useState(0);
  const phase = changePhaseAt(change, version, Date.now());

  useEffect(() => {
    if (!phase || !change) return;
    const end = phase === "on" ? changeHoldMs : changeHoldMs + changeFadeMs;
    const timer = setTimeout(() => setTick((tick) => tick + 1), Math.max(0, end - (Date.now() - change.at)));
    return () => clearTimeout(timer);
  }, [phase, change]);

  return phase;
}
