import { CaretDownIcon } from "@phosphor-icons/react";
import { useCallback, useState, type ReactNode } from "react";
import { heldRowOf, ItemMenu, type HeldRow, type ItemMenuEntry } from "./item-menu.tsx";
import { feel } from "./touch.ts";

export function MenuRow({
  lead,
  label,
  line,
  value,
  menu,
  note,
  entries,
  disabled,
}: {
  lead?: ReactNode;
  label: ReactNode;
  line?: ReactNode;
  value?: ReactNode;
  menu: string;
  note?: string;
  entries: ItemMenuEntry[];
  disabled?: boolean;
}) {
  const [row, setRow] = useState<HeldRow | null>(null);
  const close = useCallback(() => setRow(null), []);
  const shape = (
    <>
      {lead}
      <span className="ph-grow">
        <span className="ph-item-title ph-cut">{label}</span>
        {line ? <span className="ph-item-line ph-two">{line}</span> : null}
      </span>
      {value ? <span className="ph-item-value ph-cut">{value}</span> : null}
    </>
  );
  if (entries.length === 0) return <div className="ph-item">{shape}</div>;
  return (
    <>
      <button
        type="button"
        className="ph-item"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={row !== null}
        onClick={(event) => {
          feel("tap");
          setRow(heldRowOf(event.currentTarget));
        }}
      >
        {shape}
        <CaretDownIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
      </button>
      {row ? <ItemMenu label={menu} row={row} side="end" note={note} entries={entries} onClose={close} /> : null}
    </>
  );
}
