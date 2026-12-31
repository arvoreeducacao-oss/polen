import type { HtmlDeckFrameEvent } from "@polen/shared";
import { useCallback, useEffect, useState } from "react";

export const framePaintedWaitMs = 2000;

export function useFramePainted(): { painted: boolean; notice: (event: HtmlDeckFrameEvent) => void } {
  const [shown, setShown] = useState(false);
  const [painted, setPainted] = useState(false);
  useEffect(() => {
    if (!shown || painted) return;
    const timer = setTimeout(() => setPainted(true), framePaintedWaitMs);
    return () => clearTimeout(timer);
  }, [shown, painted]);
  const notice = useCallback((event: HtmlDeckFrameEvent) => {
    if (event.type === "polen:deck:shown") setShown(true);
    if (event.type === "polen:deck:painted") setPainted(true);
  }, []);
  return { painted, notice };
}
