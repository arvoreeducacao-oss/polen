import { useCallback, useMemo, useState } from "react";
import type { DriveItem } from "@polen/shared";
import { useBackCloses } from "../back-guard.tsx";

export type Picking = {
  on: boolean;
  items: DriveItem[];
  has: (itemId: string) => boolean;
  start: (item?: DriveItem) => void;
  toggle: (item: DriveItem) => void;
  pick: (items: readonly DriveItem[]) => void;
  stop: () => void;
};

type Picked = ReadonlyMap<string, DriveItem>;

const byId = (items: readonly DriveItem[]): Picked => new Map(items.map((item) => [item.id, item]));

export function toggled(picked: Picked, item: DriveItem): Picked {
  const next = new Map(picked);
  if (!next.delete(item.id)) next.set(item.id, item);
  return next;
}

export function usePicking(): Picking {
  const [picked, setPicked] = useState<Picked | null>(null);
  const stop = useCallback(() => setPicked(null), []);
  const on = picked !== null;
  useBackCloses(on, stop);
  return useMemo(
    () => ({
      on,
      items: picked ? [...picked.values()] : [],
      has: (itemId) => picked?.has(itemId) ?? false,
      start: (item) => setPicked(byId(item ? [item] : [])),
      toggle: (item) => setPicked((current) => toggled(current ?? new Map(), item)),
      pick: (items) => setPicked(byId(items)),
      stop,
    }),
    [on, picked, stop],
  );
}
