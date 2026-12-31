export const sidebarWidthLimits = {
  min: 208,
  max: 420,
  initial: 256,
  collapseBelow: 140,
  keyboardStep: 16,
} as const;

export function clampSidebarWidth(width: number): number {
  return Math.round(Math.min(sidebarWidthLimits.max, Math.max(sidebarWidthLimits.min, width)));
}

export type SidebarSize = { width: number; collapsed: boolean };

export function sidebarSizeAt(pointerWidth: number, lastWidth: number): SidebarSize {
  if (pointerWidth < sidebarWidthLimits.collapseBelow) return { width: clampSidebarWidth(lastWidth), collapsed: true };
  return { width: clampSidebarWidth(pointerWidth), collapsed: false };
}
