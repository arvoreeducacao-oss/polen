import { useLayoutEffect, useSyncExternalStore } from "react";
import { usePhoneWidth } from "../lib/layout.tsx";

let holds = 0;
const holdListeners = new Set<() => void>();

function changeHolds(by: 1 | -1): void {
  holds += by;
  for (const listener of holdListeners) listener();
}

export function holdPhone(): () => void {
  changeHolds(1);
  return () => changeHolds(-1);
}

function subscribeHolds(listener: () => void): () => void {
  holdListeners.add(listener);
  return () => holdListeners.delete(listener);
}

export function usePhoneScreens(): boolean {
  const narrow = usePhoneWidth();
  const held = useSyncExternalStore(
    subscribeHolds,
    () => holds > 0,
    () => false,
  );
  return narrow || held;
}

export function useAppliedPhoneScreens(): void {
  const on = usePhoneScreens();
  useLayoutEffect(() => {
    if (on) document.documentElement.dataset.phoneScreens = "on";
    else delete document.documentElement.dataset.phoneScreens;
  }, [on]);
}
