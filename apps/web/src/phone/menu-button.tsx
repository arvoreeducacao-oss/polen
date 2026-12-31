import type { Icon } from "@phosphor-icons/react";
import { useCallback, useState } from "react";
import { heldRowOf, ItemMenu, type HeldRow, type ItemMenuEntry } from "./item-menu.tsx";
import { feel } from "./touch.ts";

export function MenuButton({
  label,
  icon: ButtonIcon,
  round = false,
  direct = false,
  entries,
}: {
  label: string;
  icon: Icon;
  round?: boolean;
  direct?: boolean;
  entries: ItemMenuEntry[];
}) {
  const [row, setRow] = useState<HeldRow | null>(null);
  const close = useCallback(() => setRow(null), []);
  const only = direct && entries.length === 1 ? entries[0] : null;
  const shape = <ButtonIcon size={round ? 20 : 24} weight="bold" aria-hidden="true" />;
  return (
    <>
      <button
        type="button"
        className={round ? "ph-hit" : undefined}
        aria-label={label}
        aria-haspopup={only ? "dialog" : "menu"}
        aria-expanded={only ? undefined : row !== null}
        onClick={(event) => {
          feel("tap");
          if (only) only.onSelect();
          else setRow(heldRowOf(event.currentTarget));
        }}
      >
        {round ? <span className="ph-round">{shape}</span> : shape}
      </button>
      {row ? <ItemMenu label={label} row={row} side="end" entries={entries} onClose={close} /> : null}
    </>
  );
}
