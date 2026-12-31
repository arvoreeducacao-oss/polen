import { CaretDownIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { insideRoot } from "../../components/floating-place.ts";
import { Floating } from "../../components/floating.tsx";

export function useDismiss(open: boolean, close: () => void) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onMouse = (event: MouseEvent) => {
      if (root.current && !insideRoot(root.current, event.target)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("mousedown", onMouse);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onMouse);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);
  return root;
}

export function ChipMenu({
  icon,
  label,
  extra,
  children,
  width = 280,
  className = "chip",
  disabled = false,
  align = "left",
  side = "bottom",
}: {
  icon: ReactNode;
  label: ReactNode;
  extra?: ReactNode;
  children: (close: () => void) => ReactNode;
  width?: number;
  className?: string;
  disabled?: boolean;
  align?: "left" | "right";
  side?: "top" | "bottom";
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const root = useDismiss(open, close);
  return (
    <div ref={root} style={{ position: "relative" }}>
      <button
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        {icon}
        {label}
        {extra}
        <CaretDownIcon size={12} className="faint" />
      </button>
      {open ? (
        <Floating
          anchor={root}
          side={side === "top" ? "top" : "bottom"}
          align={align === "left" ? "start" : "end"}
          className="pop code-menu"
          role="menu"
          style={{ width }}
        >
          {children(close)}
        </Floating>
      ) : null}
    </div>
  );
}
