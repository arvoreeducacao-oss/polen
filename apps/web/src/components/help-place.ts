export type HelpBox = { left: number; top: number; right: number; bottom: number };
export type HelpSize = { width: number; height: number };
export type HelpSpot = { left: number; top: number; side: "bottom" | "top" };

export const helpMargin = 8;
const helpGap = 6;

export function placeHelp(anchor: HelpBox, size: HelpSize, viewport: HelpSize): HelpSpot {
  const maxLeft = Math.max(helpMargin, viewport.width - size.width - helpMargin);
  const left = Math.min(Math.max(anchor.left - helpMargin, helpMargin), maxLeft);
  const below = anchor.bottom + helpGap;
  const roomBelow = viewport.height - helpMargin - below;
  const roomAbove = anchor.top - helpGap - helpMargin;
  if (size.height > roomBelow && roomAbove > roomBelow) {
    return { left, top: Math.max(helpMargin, anchor.top - helpGap - size.height), side: "top" };
  }
  return { left, top: below, side: "bottom" };
}
