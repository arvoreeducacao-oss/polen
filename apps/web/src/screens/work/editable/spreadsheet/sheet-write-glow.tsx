import "../../motion/motion.css";
import type { FUniver } from "@univerjs/core/facade";
import { useCallback, useEffect, useState, type CSSProperties, type RefObject } from "react";
import { placeCells, type PlacedCell } from "./sheet-cell-boxes.ts";
import { rowsFittedMutationId } from "./sheet-row-heights.ts";

export const writeGlowMs = 1000;
const maxGlows = 60;

export type WriteGlow = { target: string; key: string; at: number };

export function addWriteGlows(current: readonly WriteGlow[], targets: readonly string[], now: number): WriteGlow[] {
  const fresh = new Set(targets);
  const kept = current.filter((glow) => now - glow.at < writeGlowMs && !fresh.has(glow.target));
  const added = targets.map((target) => ({ target, key: `${target}@${now}`, at: now }));
  return [...kept, ...added].slice(-maxGlows);
}

export function useWriteGlows(): [WriteGlow[], (targets: readonly string[]) => void] {
  const [glows, setGlows] = useState<WriteGlow[]>([]);
  const add = useCallback((targets: readonly string[]) => {
    if (targets.length === 0) return;
    setGlows((current) => addWriteGlows(current, targets, Date.now()));
  }, []);

  useEffect(() => {
    if (glows.length === 0) return;
    const newest = Math.max(...glows.map((glow) => glow.at));
    const timer = setTimeout(() => setGlows([]), Math.max(0, newest + writeGlowMs - Date.now()));
    return () => clearTimeout(timer);
  }, [glows]);

  return [glows, add];
}

export function SheetWriteGlow({
  api,
  stage,
  glows,
}: {
  api: FUniver | null;
  stage: RefObject<HTMLElement | null>;
  glows: readonly WriteGlow[];
}) {
  const [placed, setPlaced] = useState<PlacedCell[]>([]);
  const active = Boolean(api && glows.length > 0);

  useEffect(() => {
    const node = stage.current;
    if (!api || !node || !active) {
      setPlaced((current) => (current.length ? [] : current));
      return;
    }
    const targets = [...new Set(glows.map((glow) => glow.target))];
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
  }, [api, stage, glows, active]);

  if (!active || placed.length === 0) return null;
  const boxes = new Map(placed.map(({ id, box }) => [id, box]));
  return (
    <div
      className="sheet-write-glow"
      aria-hidden="true"
      style={{ "--write-glow": `${writeGlowMs}ms` } as CSSProperties}
    >
      {glows.map(({ target, key }) => {
        const box = boxes.get(target);
        if (!box) return null;
        return (
          <span
            key={key}
            className="write-glow"
            style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
          />
        );
      })}
    </div>
  );
}
