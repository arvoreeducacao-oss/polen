import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

export type MotionChoice = "system" | "reduced" | "full";

export const motionStorageKey = "polen-motion";

const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

const motionListeners = new Set<() => void>();

function storedMotionChoice(): MotionChoice {
  try {
    const stored = typeof window === "undefined" ? null : window.localStorage.getItem(motionStorageKey);
    return stored === "reduced" || stored === "full" ? stored : "system";
  } catch {
    return "system";
  }
}

let motionChoice: MotionChoice = storedMotionChoice();

export function resolveReducedMotion(choice: MotionChoice, systemReduced: boolean): boolean {
  if (choice === "reduced") return true;
  if (choice === "full") return false;
  return systemReduced;
}

export function motionAttribute(choice: MotionChoice): "reduce" | "full" | null {
  if (choice === "reduced") return "reduce";
  if (choice === "full") return "full";
  return null;
}

function systemPrefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia(reducedMotionQuery).matches;
}

export function currentMotionChoice(): MotionChoice {
  return motionChoice;
}

export function setMotionChoice(choice: MotionChoice): void {
  if (choice === motionChoice) return;
  motionChoice = choice;
  for (const listener of motionListeners) listener();
}

function subscribeToReducedMotion(onChange: () => void): () => void {
  motionListeners.add(onChange);
  const query = typeof window === "undefined" ? null : window.matchMedia(reducedMotionQuery);
  query?.addEventListener("change", onChange);
  return () => {
    motionListeners.delete(onChange);
    query?.removeEventListener("change", onChange);
  };
}

export function prefersReducedMotion(): boolean {
  return resolveReducedMotion(motionChoice, systemPrefersReducedMotion());
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion, () => false);
}

function rememberMotion(choice: MotionChoice): void {
  try {
    window.localStorage.setItem(motionStorageKey, choice);
  } catch {
    return;
  }
}

export function useAppliedMotion(choice: MotionChoice | undefined): void {
  useEffect(() => {
    if (!choice) return;
    rememberMotion(choice);
    setMotionChoice(choice);
    const attribute = motionAttribute(choice);
    if (attribute) document.documentElement.dataset.motion = attribute;
    else delete document.documentElement.dataset.motion;
  }, [choice]);
}

export function Collapse({ open, id, children }: { open: boolean; id?: string; children: ReactNode }) {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return (
    <div className="collapse" data-open={open} id={id} inert={!open}>
      <div className="collapse-inner">{opened ? children : null}</div>
    </div>
  );
}
