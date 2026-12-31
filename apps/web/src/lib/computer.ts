import { useSyncExternalStore } from "react";
import { requestMarkerHeader, requestMarkerValue } from "@polen/shared";

export type ComputerState = "ready" | "starting" | "unavailable";

export const startingProbeMs = 3_000;
export const unavailableProbeMs = 10_000;
export const startingWaitMs = 180_000;

type Probe = () => Promise<ComputerState | null>;

let state: ComputerState = "ready";
let timer: ReturnType<typeof setTimeout> | null = null;
let probe: Probe = probeThroughGateway;
const listeners = new Set<() => void>();

export function computerStateOf(code: string): ComputerState | null {
  if (code === "computer_starting") return "starting";
  if (code === "computer_unavailable") return "unavailable";
  return null;
}

export function computerState(): ComputerState {
  return state;
}

export function subscribeComputer(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useComputerState(): ComputerState {
  return useSyncExternalStore(subscribeComputer, computerState, () => "ready");
}

function schedule(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (state === "ready") return;
  timer = setTimeout(
    () => {
      timer = null;
      void checkComputer();
    },
    state === "starting" ? startingProbeMs : unavailableProbeMs,
  );
}

export function setComputerState(next: ComputerState): void {
  if (state === next) return;
  state = next;
  schedule();
  for (const listener of [...listeners]) listener();
}

export async function checkComputer(): Promise<ComputerState> {
  const seen = await probe().catch(() => null);
  if (seen && seen !== state) setComputerState(seen);
  else schedule();
  return state;
}

export function waitForComputer(limitMs: number): Promise<boolean> {
  if (state === "ready") return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ready: boolean) => {
      clearTimeout(limit);
      unsubscribe();
      resolve(ready);
    };
    const limit = setTimeout(() => done(false), limitMs);
    const unsubscribe = subscribeComputer(() => {
      if (state === "ready") done(true);
      else if (state === "unavailable") done(false);
    });
  });
}

async function probeThroughGateway(): Promise<ComputerState | null> {
  let response: Response;
  try {
    response = await fetch("/api/me", {
      headers: { [requestMarkerHeader]: requestMarkerValue },
      credentials: "same-origin",
    });
  } catch {
    return null;
  }
  if (response.ok) return "ready";
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  return computerStateOf(body.error ?? "") ?? (response.status >= 500 ? "unavailable" : "ready");
}

export function resetComputerForTests(next: Probe = probeThroughGateway): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  state = "ready";
  probe = next;
  listeners.clear();
}
