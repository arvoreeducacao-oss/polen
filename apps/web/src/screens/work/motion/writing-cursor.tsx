import "./motion.css";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useI18n } from "../../../lib/i18n.tsx";
import { prefersReducedMotion } from "../../../components/motion.tsx";

export type CursorPlace = { top: number; left: number; height: number };

function lastTextNode(element: Element): Text | null {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let last: Text | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.textContent) last = node as Text;
  }
  return last;
}

export function caretPlace(host: HTMLElement, target: Element): CursorPlace {
  const origin = host.getBoundingClientRect();
  const text = lastTextNode(target);
  if (text) {
    const range = document.createRange();
    const length = text.textContent?.length ?? 0;
    range.setStart(text, Math.max(0, length - 1));
    range.setEnd(text, length);
    const rects = range.getClientRects();
    const rect = rects[rects.length - 1] ?? range.getBoundingClientRect();
    if (rect.height > 0) {
      return { top: rect.top - origin.top, left: rect.right - origin.left, height: rect.height };
    }
  }
  const box = target.getBoundingClientRect();
  return { top: box.top - origin.top, left: box.left - origin.left, height: Math.min(box.height || 22, 28) };
}

export function WritingCursor({
  host,
  focus,
  revision,
  locate,
}: {
  host: RefObject<HTMLElement | null>;
  focus: string | null;
  revision: unknown;
  locate: (host: HTMLElement, target: string) => Element | null;
}) {
  const { t } = useI18n();
  const [place, setPlace] = useState<CursorPlace | null>(null);
  const cursor = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const node = host.current;
    if (!node || !focus) {
      setPlace(null);
      return;
    }
    const measure = () => {
      const target = locate(node, focus);
      setPlace(target ? caretPlace(node, target) : null);
    };
    measure();
    const frame = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(frame);
  }, [focus, host, locate, revision]);

  useEffect(() => {
    if (!place) return;
    cursor.current?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [place]);

  if (!place) return null;
  return (
    <span
      ref={cursor}
      className="writing-cursor"
      aria-hidden="true"
      style={{ transform: `translate(${place.left}px, ${place.top}px)`, height: place.height }}
    >
      <span className="writing-cursor-label">{t("app.name")}</span>
    </span>
  );
}
