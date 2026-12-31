import "../../motion/motion.css";
import type { FUniver } from "@univerjs/core/facade";
import { useEffect, useState, type CSSProperties, type RefObject } from "react";
import { changeFadeMs } from "../../motion/change-highlight.ts";
import type { ChangeMark } from "../kind-view.tsx";
import { placeCells, type PlacedCell } from "./sheet-cell-boxes.ts";
import { rowsFittedMutationId } from "./sheet-row-heights.ts";

export function SheetChangeOverlay({
  api,
  stage,
  changed,
}: {
  api: FUniver | null;
  stage: RefObject<HTMLElement | null>;
  changed: ChangeMark | null;
}) {
  const [placed, setPlaced] = useState<PlacedCell[]>([]);
  const targets = changed?.targets;
  const active = Boolean(api && targets && targets.length > 0 && changed?.phase);

  useEffect(() => {
    const node = stage.current;
    if (!api || !node || !targets || !active) {
      setPlaced((current) => (current.length ? [] : current));
      return;
    }
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setPlaced(placeCells(api, node, targets)));
    };
    measure();
    const subscriptions = [
      api.addEvent(api.Event.Scroll, measure),
      api.addEvent(api.Event.SheetZoomChanged, measure),
      api.addEvent(api.Event.ActiveSheetChanged, measure),
      api.addEvent(api.Event.CommandExecuted, (event) => {
        if (event.id === rowsFittedMutationId) measure();
      }),
    ];
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      for (const subscription of subscriptions) subscription.dispose();
    };
  }, [api, stage, targets, active]);

  if (!active || placed.length === 0) return null;
  return (
    <div
      className="change-overlay sheet-change-overlay"
      data-phase={changed?.phase}
      aria-hidden="true"
      style={{ "--change-fade": `${changeFadeMs}ms` } as CSSProperties}
    >
      {placed.map(({ id, box }) => (
        <span
          key={id}
          className="change-box"
          style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
        />
      ))}
    </div>
  );
}
