import { useEffect, useState } from "react";
import { LifecycleStages } from "@univerjs/core";
import type { FUniver } from "@univerjs/core/facade";

const longestDrawMs = 2_500;

export function useSheetDrawn(api: FUniver | null): boolean {
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    setDrawn(false);
    if (!api) return;
    let frame = 0;
    const show = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => setDrawn(true));
      });
    };
    const subscription = api.addEvent(api.Event.LifeCycleChanged, ({ stage }) => {
      if (stage >= LifecycleStages.Rendered) show();
    });
    if (api.getCurrentLifecycleStage() >= LifecycleStages.Rendered) show();
    const giveUp = setTimeout(() => setDrawn(true), longestDrawMs);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(giveUp);
      subscription.dispose();
    };
  }, [api]);
  return drawn;
}
