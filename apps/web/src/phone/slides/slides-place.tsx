import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { SlideStageContext, type SlideStage } from "../../screens/slides/slide-stage.ts";
import { useBackCloses } from "../back-guard.tsx";
import { holdWriting } from "../writing.ts";
import { SlideList } from "./slide-list.tsx";
import { SlideRoomContext, type SlideRoom } from "./slide-room.ts";

function OpenSlide({ onDone }: { onDone: () => void }) {
  const latest = useRef(onDone);
  useEffect(() => {
    latest.current = onDone;
  });
  useEffect(() => holdWriting({ done: () => latest.current() }), []);
  useBackCloses(true, onDone);
  return null;
}

const stage: SlideStage = { List: SlideList, Open: OpenSlide };

export function SlidesPlace({ onPresent, onAsk, onComment, onCount, children }: SlideRoom & { children: ReactNode }) {
  const room = useMemo(() => ({ onPresent, onAsk, onComment, onCount }), [onPresent, onAsk, onComment, onCount]);
  return (
    <SlideRoomContext.Provider value={room}>
      <SlideStageContext.Provider value={stage}>{children}</SlideStageContext.Provider>
    </SlideRoomContext.Provider>
  );
}
