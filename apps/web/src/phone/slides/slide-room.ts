import { createContext, useCallback, useContext, useState } from "react";

export type SlideRoom = {
  onPresent: ((slideId: string) => void) | null;
  onAsk: ((number: number) => void) | null;
  onComment: (() => void) | null;
  onCount: (count: number) => void;
};

export const SlideRoomContext = createContext<SlideRoom | null>(null);

export function useSlideRoom(): SlideRoom {
  const room = useContext(SlideRoomContext);
  if (!room) throw new Error("The slides on the phone are drawn inside the screen of their file.");
  return room;
}

export function useSlideCount(place: string): { count: number | null; onCount: (count: number) => void } {
  const [counted, setCounted] = useState<{ place: string; count: number } | null>(null);
  const onCount = useCallback(
    (count: number) =>
      setCounted((before) => (before?.place === place && before.count === count ? before : { place, count })),
    [place],
  );
  return { count: counted?.place === place ? counted.count : null, onCount };
}
