import type { HtmlDeckFrameEvent } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useLayoutEffect, useState } from "react";

export type SelectedElement = Extract<HtmlDeckFrameEvent, { type: "polen:deck:select" }>;

const toolbarHeight = 38;
const toolbarGap = 10;

export function elementKey(selected: Pick<SelectedElement, "tag">): MessageKey | null {
  if (selected.tag === "img") return "deck.element.image";
  if (selected.tag === "svg") return "deck.element.drawing";
  return null;
}

export function elementTarget(slideId: string, selected: Pick<SelectedElement, "selector" | "label">): string {
  const text = selected.label.trim().slice(0, 60);
  return (text ? `${slideId} ${selected.selector} "${text}"` : `${slideId} ${selected.selector}`).slice(0, 120);
}

export function toolbarPlace(
  rect: SelectedElement["rect"],
  scale: number,
  stage: { width: number; height: number },
): { top: number; left?: number; right?: number } {
  const below = (rect.y + rect.h) * scale + toolbarGap;
  const above = rect.y * scale - toolbarHeight - toolbarGap;
  const top =
    below + toolbarHeight <= stage.height ? below : above >= 0 ? above : stage.height - toolbarHeight - toolbarGap;
  const center = (rect.x + rect.w / 2) * scale;
  if (center <= stage.width / 2) return { top, left: Math.max(toolbarGap, rect.x * scale) };
  return { top, right: Math.max(toolbarGap, stage.width - (rect.x + rect.w) * scale) };
}

export function useStageSize(): { ref: (node: HTMLDivElement | null) => void; width: number; height: number } {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!node) return;
    const measure = () => setSize({ width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return { ref: setNode, ...size };
}
