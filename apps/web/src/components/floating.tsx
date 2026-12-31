import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type AriaRole,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  placeFloating,
  setFloatingOwner,
  type FloatingAlign,
  type FloatingPlacement,
  type FloatingSide,
} from "./floating-place.ts";

export function Floating({
  anchor,
  side = "bottom",
  align = "end",
  offset = 4,
  className,
  style,
  role,
  id,
  label,
  state,
  children,
}: {
  anchor: RefObject<HTMLElement | null>;
  side?: FloatingSide;
  align?: FloatingAlign;
  offset?: number;
  className?: string;
  style?: CSSProperties;
  role?: AriaRole;
  id?: string;
  label?: string;
  state?: "open" | "closed";
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<(FloatingPlacement & { scrolls: boolean }) | null>(null);

  const place = useCallback(() => {
    const target = anchor.current;
    const element = panel.current;
    if (!target || !element) return;
    const next = placeFloating(
      target.getBoundingClientRect(),
      { width: element.offsetWidth, height: element.scrollHeight },
      { width: window.innerWidth, height: window.innerHeight },
      { side, align },
      offset,
    );
    setPlacement({ ...next, scrolls: element.scrollHeight > next.maxHeight });
  }, [anchor, side, align, offset]);

  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    setFloatingOwner(element, anchor.current);
    place();
    let frame = 0;
    const follow = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    window.addEventListener("resize", follow);
    window.addEventListener("scroll", follow, true);
    const observer = new ResizeObserver(follow);
    observer.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", follow);
      window.removeEventListener("scroll", follow, true);
      observer.disconnect();
      setFloatingOwner(element, null);
    };
  }, [anchor, place]);

  return createPortal(
    <div
      ref={panel}
      id={id}
      role={role}
      aria-label={label}
      className={className}
      data-floating=""
      data-side={placement?.side ?? side}
      data-align={placement?.align ?? align}
      data-state={state}
      style={{
        ...style,
        position: "fixed",
        zIndex: style?.zIndex ?? 80,
        right: "auto",
        bottom: "auto",
        left: placement?.left ?? 0,
        top: placement?.top ?? 0,
        maxHeight: placement ? Math.min(placement.maxHeight, numeric(style?.maxHeight) ?? Infinity) : undefined,
        overflowY: placement?.scrolls ? "auto" : style?.overflowY,
        visibility: placement ? undefined : "hidden",
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

function numeric(value: CSSProperties["maxHeight"]): number | undefined {
  return typeof value === "number" ? value : undefined;
}
