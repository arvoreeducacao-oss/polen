import { CheckIcon, type Icon } from "@phosphor-icons/react";
import { useCallback, useRef, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useBackCloses } from "./back-guard.tsx";
import { useFocusInside } from "./focus-inside.ts";
import { safeEdges, type SafeEdges } from "./safe-edges.ts";

export type ItemMenuEntry = {
  id: string;
  label: string;
  icon?: Icon;
  chosen?: boolean;
  danger?: boolean;
  apart?: boolean;
  disabled?: boolean;
  onSelect: () => void;
};

export type HeldRow = { top: number; height: number };

const entryHeight = 46;
const noteHeight = 34;
const menuPadding = 12;
const gap = 8;
const margin = 12;
const barHeight = 56;

export function heldRowOf(row: Element): HeldRow {
  const rect = row.getBoundingClientRect();
  return { top: rect.top, height: rect.height };
}

export function menuPlace(input: {
  row: HeldRow;
  entries: number;
  note?: boolean;
  bar?: boolean;
  height: number;
  edges?: SafeEdges;
}): {
  bar: number;
  row: number;
  menu: number;
} {
  const menuHeight = input.entries * entryHeight + (input.note ? noteHeight : 0) + menuPadding;
  const barRoom = input.bar ? barHeight + gap : 0;
  const ceiling = Math.max(margin, input.edges?.top ?? 0);
  const floor = input.height - Math.max(margin, input.edges?.bottom ?? 0);
  const highest = ceiling + barRoom;
  const at = (row: number, menu: number) => ({ bar: row - barRoom, row, menu });
  const lowest = Math.max(highest, floor - input.row.height);
  const row = Math.min(Math.max(input.row.top, highest), lowest);
  const below = row + input.row.height + gap;
  if (below + menuHeight <= floor) return at(row, below);
  const above = row - barRoom - gap - menuHeight;
  if (above >= ceiling) return at(row, above);
  const menu = Math.max(ceiling, floor - menuHeight);
  return at(Math.max(highest, menu - gap - input.row.height), menu);
}

export function ItemMenu({
  label,
  row,
  lifted,
  note,
  bar,
  className,
  side = "start",
  entries,
  onClose,
}: {
  label: string;
  row: HeldRow;
  lifted?: ReactNode;
  note?: string;
  bar?: (close: () => void) => ReactNode;
  className?: string;
  side?: "start" | "end";
  entries: ItemMenuEntry[];
  onClose: () => void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const latest = useRef(onClose);
  latest.current = onClose;
  const close = useCallback(() => latest.current(), []);
  useBackCloses(true, close);
  useFocusInside(true, layer, close);
  const place = menuPlace({
    row,
    entries: entries.length,
    note: Boolean(note),
    bar: Boolean(bar),
    height: window.visualViewport?.height ?? window.innerHeight,
    edges: safeEdges(),
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    const at = items.findIndex((item) => item === document.activeElement);
    const next = event.key === "ArrowDown" ? at + 1 : at - 1;
    items.at(next % items.length)?.focus();
  };

  return createPortal(
    <div ref={layer} className={className ? `ph-layer ${className}` : "ph-layer"} data-state="open">
      <div className="ph-dim" aria-hidden="true" onClick={close} />
      {lifted ? (
        <div className="ph-lift" style={{ top: place.row }} aria-hidden="true" inert>
          {lifted}
        </div>
      ) : null}
      {bar ? (
        <div className="ph-lift-bar" style={{ top: place.bar }}>
          {bar(close)}
        </div>
      ) : null}
      <div
        className={side === "end" ? "ph-menu ph-menu-end" : "ph-menu"}
        role="menu"
        aria-label={label}
        data-first-focus
        tabIndex={-1}
        style={{ top: place.menu }}
        onKeyDown={onKeyDown}
      >
        {note ? (
          <p className="ph-menu-note" role="presentation">
            {note}
          </p>
        ) : null}
        {entries.map(({ id, icon: EntryIcon, chosen, label: name, danger, apart, disabled, onSelect }) => (
          <button
            key={id}
            type="button"
            role={chosen === undefined ? "menuitem" : "menuitemradio"}
            aria-checked={chosen}
            className={`ph-menu-row${danger ? " danger" : ""}${apart ? " apart" : ""}`}
            disabled={disabled}
            onClick={() => {
              close();
              onSelect();
            }}
          >
            {EntryIcon ? (
              <EntryIcon size={22} weight="bold" aria-hidden="true" />
            ) : (
              <span className="ph-menu-mark" aria-hidden="true">
                {chosen ? <CheckIcon size={20} weight="bold" /> : null}
              </span>
            )}
            <span className="ph-cut">{name}</span>
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
