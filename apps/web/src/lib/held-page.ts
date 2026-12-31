import { useEffect } from "react";

const holders = new Set<symbol>();

export function holdPage(): () => void {
  const holder = Symbol("page");
  holders.add(holder);
  return () => {
    holders.delete(holder);
  };
}

export function pageHeld(): boolean {
  return holders.size > 0;
}

export function useHeldPage(held: boolean): void {
  useEffect(() => (held ? holdPage() : undefined), [held]);
}
