import { CaretLeftIcon } from "@phosphor-icons/react";
import { useLayoutEffect, useRef, type ReactNode, type Ref, type RefObject } from "react";
import { useI18n } from "../lib/i18n.tsx";
import { RoomCallStrip } from "./call/call-strip.tsx";
import { useRoomHoldsCall } from "./call/use-call.ts";
import { useLeave } from "./leave.ts";
import { PullToRefresh } from "./pull-to-refresh.tsx";
import "./room.css";

export function RoomButton({
  label,
  pressed,
  opens,
  disabled,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  opens?: "dialog";
  disabled?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="ph-round-glass ph-glass"
      aria-label={label}
      aria-pressed={pressed}
      aria-haspopup={opens}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function useMeasured(
  root: RefObject<HTMLElement | null>,
  part: RefObject<HTMLElement | null>,
  shown: boolean,
  name: string,
): void {
  useLayoutEffect(() => {
    const element = part.current;
    const frame = root.current;
    if (!element || !frame || !shown) return;
    const measure = () => frame.style.setProperty(name, `${element.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      frame.style.removeProperty(name);
    };
  }, [root, part, shown, name]);
}

export function PhoneRoom({
  parent = "/",
  className,
  top,
  title,
  actions,
  over,
  dock,
  scroller,
  refreshes,
  children,
}: {
  parent?: string;
  className?: string;
  top?: ReactNode;
  title?: ReactNode;
  actions?: ReactNode;
  over?: ReactNode;
  dock?: ReactNode;
  scroller?: Ref<HTMLDivElement>;
  refreshes?: boolean;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const leave = useLeave(parent);
  const root = useRef<HTMLElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const headed = top !== undefined;
  const holdsCall = useRoomHoldsCall();
  const docked = holdsCall || (dock !== undefined && dock !== null);
  useMeasured(root, head, headed, "--ph-head");
  useMeasured(root, bottom, docked, "--ph-dock");
  return (
    <main ref={root} className={className ? `main ph-screen ph-room ${className}` : "main ph-screen ph-room"}>
      {headed ? (
        <div ref={head} className="ph-room-head">
          {top}
        </div>
      ) : (
        <header className="ph-room-top">
          <RoomButton label={t("common.back")} onClick={leave}>
            <CaretLeftIcon size={20} weight="bold" aria-hidden="true" />
          </RoomButton>
          <div className="ph-room-title">{title}</div>
          {actions}
        </header>
      )}
      <div ref={scroller} className="ph-room-scroll" data-ph-scroll>
        {refreshes ? <PullToRefresh /> : null}
        {children}
      </div>
      {over}
      {docked ? (
        <div ref={bottom} className="ph-room-dock">
          {holdsCall ? <RoomCallStrip /> : null}
          {dock}
        </div>
      ) : null}
    </main>
  );
}
