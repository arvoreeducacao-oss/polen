import "./pointer-menu.css";
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Floating } from "./floating.tsx";

type Icon = ComponentType<{ size?: number; className?: string }>;

export type MenuPoint = { x: number; y: number };

export type PointerSource = {
  clientX: number;
  clientY: number;
  currentTarget: Pick<Element, "getBoundingClientRect"> | EventTarget | null;
};

export function menuPointOf(event: PointerSource): MenuPoint {
  if (event.clientX !== 0 || event.clientY !== 0) return { x: event.clientX, y: event.clientY };
  const target = event.currentTarget;
  if (!target || !("getBoundingClientRect" in target)) return { x: 0, y: 0 };
  const rect = target.getBoundingClientRect();
  return { x: rect.left + 12, y: rect.bottom };
}

export function MenuRow({
  Icon,
  label,
  hint,
  danger,
  disabled,
  onClick,
}: {
  Icon: Icon;
  label: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button className={danger ? "menu-row danger" : "menu-row"} role="menuitem" disabled={disabled} onClick={onClick}>
      <Icon size={16} className="menu-icon" />
      <span className="pointer-menu-label">{label}</span>
      {hint ? <span className="pointer-menu-hint">{hint}</span> : null}
    </button>
  );
}

export function MenuConfirm({
  text,
  cancel,
  confirm,
  busy,
  onCancel,
  onConfirm,
}: {
  text: string;
  cancel: string;
  confirm: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="pointer-menu-confirm" role="group">
      <p>{text}</p>
      <div className="pointer-menu-confirm-actions">
        <button className="btn sm" onClick={onCancel}>
          {cancel}
        </button>
        <button className="btn sm danger" onClick={onConfirm} disabled={busy}>
          {confirm}
        </button>
      </div>
    </div>
  );
}

export function PointerMenu({
  point,
  label,
  side,
  className,
  onClose,
  children,
}: {
  point: MenuPoint;
  label: string;
  side: "top" | "bottom";
  className?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [anchored, setAnchored] = useState(false);
  useEffect(() => {
    setAnchored(true);
    const close = (event: Event) => {
      const menu = document.querySelector(".pointer-menu");
      if (event instanceof KeyboardEvent) {
        if (event.key === "Escape") onClose();
        return;
      }
      if (menu && event.target instanceof Node && menu.contains(event.target)) return;
      onClose();
    };
    document.addEventListener("mousedown", close, true);
    document.addEventListener("keydown", close, true);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("mousedown", close, true);
      document.removeEventListener("keydown", close, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);
  useEffect(() => {
    if (anchored) document.querySelector<HTMLButtonElement>(".pointer-menu .menu-row:not(:disabled)")?.focus();
  }, [anchored]);
  return (
    <>
      {createPortal(
        <span
          ref={anchor}
          className="pointer-menu-anchor"
          style={{ left: point.x, top: point.y }}
          aria-hidden="true"
        />,
        document.body,
      )}
      {anchored ? (
        <Floating
          anchor={anchor}
          side={side}
          align="start"
          offset={2}
          className={`pop artifact-menu pointer-menu${className ? ` ${className}` : ""}`}
          role="menu"
          label={label}
        >
          {children}
        </Floating>
      ) : null}
    </>
  );
}
