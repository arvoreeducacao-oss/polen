import { useRef, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { clampSidebarWidth, sidebarSizeAt, sidebarWidthLimits, type SidebarSize } from "@polen/shared";
import { useI18n } from "../lib/i18n.tsx";

const resizingClass = "side-resizing";

export function sidebarSizeAfterKey(key: string, size: SidebarSize): SidebarSize | null {
  if (key === "Enter") return { ...size, collapsed: !size.collapsed };
  if (key === "ArrowRight") {
    if (size.collapsed) return { ...size, collapsed: false };
    return { ...size, width: clampSidebarWidth(size.width + sidebarWidthLimits.keyboardStep) };
  }
  if (key === "ArrowLeft") {
    if (size.collapsed) return null;
    if (size.width <= sidebarWidthLimits.min) return { ...size, collapsed: true };
    return { ...size, width: clampSidebarWidth(size.width - sidebarWidthLimits.keyboardStep) };
  }
  return null;
}

export function SidebarResizeHandle({
  sideRef,
  size,
  onPreview,
  onCommit,
}: {
  sideRef: RefObject<HTMLElement | null>;
  size: SidebarSize;
  onPreview: (size: SidebarSize) => void;
  onCommit: (size: SidebarSize) => void;
}) {
  const { t } = useI18n();
  const drag = useRef<{ left: number; size: SidebarSize; moved: boolean } | null>(null);

  const finish = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    document.documentElement.classList.remove(resizingClass);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    if (current.moved) onCommit(current.size);
  };

  return (
    <div
      className="side-resize"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={t("nav.resize")}
      aria-valuemin={sidebarWidthLimits.min}
      aria-valuemax={sidebarWidthLimits.max}
      aria-valuenow={size.collapsed ? sidebarWidthLimits.min : size.width}
      aria-valuetext={size.collapsed ? t("nav.resizeCollapsed") : undefined}
      title={t("nav.resize")}
      onPointerDown={(event) => {
        if (event.button !== 0 || !sideRef.current) return;
        event.preventDefault();
        drag.current = { left: sideRef.current.getBoundingClientRect().left, size, moved: false };
        event.currentTarget.setPointerCapture(event.pointerId);
        document.documentElement.classList.add(resizingClass);
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current) return;
        const next = sidebarSizeAt(event.clientX - current.left, current.size.width);
        if (next.width === current.size.width && next.collapsed === current.size.collapsed) return;
        drag.current = { ...current, size: next, moved: true };
        onPreview(next);
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onDoubleClick={() => onCommit({ width: sidebarWidthLimits.initial, collapsed: false })}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        const next = sidebarSizeAfterKey(event.key, size);
        if (!next) return;
        event.preventDefault();
        onCommit(next);
      }}
    />
  );
}
