import { CircleNotchIcon, DotsThreeIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { insideRoot } from "../../components/floating-place.ts";
import { Floating } from "../../components/floating.tsx";

export function Dialog({
  labelledBy,
  onClose,
  children,
}: {
  labelledBy: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="dialog-scrim" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="dialog co-dialog" role="dialog" aria-modal="true" aria-labelledby={labelledBy}>
        {children}
      </div>
    </div>
  );
}

export type RowAction = {
  label: string;
  onSelect: () => void;
  danger?: boolean;
  confirm?: string;
  disabled?: boolean;
  title?: string;
};

export function RowMenu({ label, busy, actions }: { label: string; busy?: boolean; actions: RowAction[] }) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (box.current && !insideRoot(box.current, event.target)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const plain = actions.filter((action) => !action.danger);
  const dangerous = actions.filter((action) => action.danger);
  const item = (action: RowAction) => (
    <button
      key={action.label}
      role="menuitem"
      className={`menu-row${action.danger ? " co-danger" : ""}`}
      disabled={action.disabled}
      title={action.title}
      onClick={() => {
        if (action.confirm && confirming !== action.label) {
          setConfirming(action.label);
          return;
        }
        setOpen(false);
        action.onSelect();
      }}
    >
      {action.confirm && confirming === action.label ? action.confirm : action.label}
    </button>
  );

  return (
    <div ref={box} className="co-menu" role="cell">
      <button
        className="ib"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        onClick={() => {
          setOpen((value) => !value);
          setConfirming(null);
        }}
      >
        {busy ? <CircleNotchIcon size={16} className="spin" /> : <DotsThreeIcon size={18} />}
      </button>
      {open ? (
        <Floating anchor={box} side="bottom" align="end" className="pop co-pop" role="menu">
          {plain.map(item)}
          {plain.length > 0 && dangerous.length > 0 ? <div className="divider" /> : null}
          {dangerous.map(item)}
        </Floating>
      ) : null}
    </div>
  );
}
