import { safeEdges } from "../safe-edges.ts";

const gap = 14;
export const passageBarHeight = 48;

export function passageBarTop({
  first,
  last,
  head,
  floor,
}: {
  first: number;
  last: number;
  head: number;
  floor: number;
}): number | null {
  if (last < head || first > floor) return null;
  return Math.max(head, Math.min(last + gap, floor - passageBarHeight));
}

export function chosenRange(root: HTMLElement): Range | null {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer) || !selection.toString().trim()) return null;
  return range;
}

const lowerEdges = ".ph-doc-tools, .ph-room-dock, .ph-file-bar";
const upperEdges = ".ph-room-head, .ph-file-head";

function shownEdges(selector: string, side: "top" | "bottom"): number[] {
  return [...document.querySelectorAll(selector)]
    .map((element) => element.getBoundingClientRect())
    .filter((rect) => rect.height > 0)
    .map((rect) => rect[side]);
}

export function passagePlace(range: Range): number | null {
  const lines = [...range.getClientRects()].filter((rect) => rect.width > 0);
  const first = lines[0];
  const last = lines.at(-1);
  if (!first || !last) return null;
  const height = window.visualViewport?.height ?? window.innerHeight;
  const edges = safeEdges();
  return passageBarTop({
    first: first.top,
    last: last.bottom,
    head: Math.max(edges.top, ...shownEdges(upperEdges, "bottom")) + 4,
    floor: Math.min(height - edges.bottom, ...shownEdges(lowerEdges, "top")) - 8,
  });
}
