import { XIcon } from "@phosphor-icons/react";
import { useCallback, useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../lib/i18n.tsx";
import { useBackCloses } from "./back-guard.tsx";
import { useFocusInside } from "./focus-inside.ts";

const closeDistance = 96;
const closeSpeed = 0.6;

export function dragCloses(input: { distance: number; ms: number }): boolean {
  if (input.distance <= 12) return false;
  return input.distance > closeDistance || input.distance / Math.max(input.ms, 1) > closeSpeed;
}

function useDragToClose(panel: { current: HTMLElement | null }, onClose: () => void) {
  const drag = useRef<{ id: number; y: number; at: number } | null>(null);
  const settle = () => {
    const root = panel.current;
    drag.current = null;
    if (!root) return;
    root.style.transition = "";
    root.style.transform = "";
  };
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.target instanceof Element && event.target.closest("button, a, input, textarea")) return;
      drag.current = { id: event.pointerId, y: event.clientY, at: event.timeStamp };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const root = panel.current;
      if (!drag.current || drag.current.id !== event.pointerId || !root) return;
      const distance = Math.max(0, event.clientY - drag.current.y);
      root.style.transition = "none";
      root.style.transform = `translateY(${distance}px)`;
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const from = drag.current;
      if (!from || from.id !== event.pointerId) return;
      const closes = dragCloses({ distance: event.clientY - from.y, ms: event.timeStamp - from.at });
      if (!closes) return settle();
      settle();
      onClose();
    },
    onPointerCancel: settle,
  };
}

const leaveMs = 180;

export function Sheet({
  title,
  sub,
  lead,
  label,
  className,
  keeps = false,
  foot,
  onClose,
  children,
}: {
  title?: ReactNode;
  sub?: ReactNode;
  lead?: ReactNode;
  label?: string;
  className?: string;
  keeps?: boolean;
  foot?: (close: () => void) => ReactNode;
  onClose: () => void;
  children: ReactNode | ((close: () => void) => ReactNode);
}) {
  const { t } = useI18n();
  const [leaving, setLeaving] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const titleId = useId();
  const latest = useRef(onClose);
  latest.current = onClose;
  const kept = useRef(keeps);
  kept.current = keeps;
  const close = useCallback(() => setLeaving(true), []);
  const letGo = useCallback(() => {
    if (!kept.current) setLeaving(true);
  }, []);
  const drag = useDragToClose(panel, letGo);
  useBackCloses(!leaving, close);
  useFocusInside(!leaving, panel, letGo);
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => latest.current(), leaveMs);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  return createPortal(
    <div className="ph-layer" data-state={leaving ? "closed" : "open"}>
      <div className="ph-dim" aria-hidden="true" onClick={letGo} />
      <section
        ref={panel}
        className={className ? `ph-sheet ${className}` : "ph-sheet"}
        role="dialog"
        aria-modal="true"
        aria-label={title ? undefined : label}
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
      >
        <div className="ph-sheet-head" {...drag}>
          <span className="ph-grab" aria-hidden="true" />
          {title ? (
            <div className="ph-sheet-title">
              {lead}
              <span className="ph-grow">
                <h2 id={titleId}>{title}</h2>
                {sub ? <span className="ph-sheet-sub">{sub}</span> : null}
              </span>
              <button type="button" className="ph-hit" aria-label={t("common.close")} onClick={close}>
                <span className="ph-round">
                  <XIcon size={18} weight="bold" aria-hidden="true" />
                </span>
              </button>
            </div>
          ) : null}
        </div>
        <div className="ph-sheet-body">{typeof children === "function" ? children(close) : children}</div>
        {foot ? <div className="ph-sheet-foot">{foot(close)}</div> : null}
      </section>
    </div>,
    document.body,
  );
}
