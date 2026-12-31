import "./motion.css";
import { useEffect, useState, type CSSProperties, type RefObject } from "react";
import { changeFadeMs, type ChangePhase } from "./change-highlight.ts";

export type ChangeBox = { id: string; top: number; left: number; width: number; height: number };

const boxPadding = 4;

export function changeBoxes(host: HTMLElement, elements: readonly { id: string; element: Element }[]): ChangeBox[] {
  const origin = host.getBoundingClientRect();
  return elements.flatMap(({ id, element }) => {
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return [];
    return [
      {
        id,
        top: rect.top - origin.top + host.scrollTop - boxPadding,
        left: rect.left - origin.left + host.scrollLeft - boxPadding,
        width: rect.width + boxPadding * 2,
        height: rect.height + boxPadding * 2,
      },
    ];
  });
}

export function ChangeOverlay({
  host,
  targets,
  phase,
  locate,
  labelFor,
}: {
  host: RefObject<HTMLElement | null>;
  targets: readonly string[];
  phase: ChangePhase | null;
  locate: (host: HTMLElement, target: string) => Element | null;
  labelFor?: (target: string) => string | null;
}) {
  const [boxes, setBoxes] = useState<ChangeBox[]>([]);
  const active = phase !== null && targets.length > 0;

  useEffect(() => {
    const node = host.current;
    if (!active || !node) {
      setBoxes((current) => (current.length ? [] : current));
      return;
    }
    const measure = () => {
      const found = targets.flatMap((id) => {
        const element = locate(node, id);
        return element ? [{ id, element }] : [];
      });
      setBoxes(changeBoxes(node, found));
    };
    measure();
    const frame = requestAnimationFrame(measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [active, host, locate, targets]);

  if (!active || boxes.length === 0) return null;
  return (
    <div
      className="change-overlay"
      data-phase={phase}
      aria-hidden="true"
      style={{ "--change-fade": `${changeFadeMs}ms` } as CSSProperties}
    >
      {boxes.map((box) => {
        const label = labelFor?.(box.id);
        return (
          <span
            key={box.id}
            className={`change-box${label ? " labelled" : ""}`}
            style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
          >
            {label ? <span className="change-label">{label}</span> : null}
          </span>
        );
      })}
    </div>
  );
}
