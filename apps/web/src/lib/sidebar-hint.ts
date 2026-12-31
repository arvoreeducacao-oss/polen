import { clampSidebarWidth, sidebarWidthLimits, type SidebarSize } from "@polen/shared";

export const sidebarHintKey = "polen-sidebar-size";

export const defaultSidebarSize: SidebarSize = { width: sidebarWidthLimits.initial, collapsed: false };

export function parseSidebarHint(raw: string | null): SidebarSize | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const width = "width" in parsed && typeof parsed.width === "number" ? parsed.width : null;
    const collapsed = "collapsed" in parsed && typeof parsed.collapsed === "boolean" ? parsed.collapsed : null;
    if (width === null || collapsed === null || !Number.isFinite(width)) return null;
    return { width: clampSidebarWidth(width), collapsed };
  } catch {
    return null;
  }
}

export function readSidebarHint(): SidebarSize {
  try {
    return parseSidebarHint(window.localStorage.getItem(sidebarHintKey)) ?? defaultSidebarSize;
  } catch {
    return defaultSidebarSize;
  }
}

export function rememberSidebarHint(size: SidebarSize): void {
  try {
    window.localStorage.setItem(sidebarHintKey, JSON.stringify(size));
  } catch {
    return;
  }
}
