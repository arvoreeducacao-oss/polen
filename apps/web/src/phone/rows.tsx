import { CaretRightIcon, CheckIcon, type Icon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { feel } from "./touch.ts";

function Words({ label, line, whole }: { label: ReactNode; line?: ReactNode; whole?: boolean }) {
  return (
    <span className="ph-grow">
      <span className="ph-item-title ph-cut">{label}</span>
      {line ? <span className={whole ? "ph-item-line" : "ph-item-line ph-two"}>{line}</span> : null}
    </span>
  );
}

export function GoRow({
  icon: RowIcon,
  label,
  line,
  value,
  to,
}: {
  icon?: Icon;
  label: string;
  line?: ReactNode;
  value?: string | null;
  to: string;
}) {
  return (
    <Link className="ph-item ph-item-slim" to={to} draggable={false} onClick={() => feel("tap")}>
      {RowIcon ? <RowIcon size={22} weight="bold" className="ph-item-icon" aria-hidden="true" /> : null}
      <Words label={label} line={line} />
      {value ? <span className="ph-item-value ph-cut">{value}</span> : null}
      <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
    </Link>
  );
}

export function OpenRow({
  icon: RowIcon,
  label,
  line,
  value,
  acts,
  danger,
  disabled,
  onOpen,
}: {
  icon?: Icon;
  label: string;
  line?: string | null;
  value?: ReactNode;
  acts?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className={danger ? "ph-item ph-item-slim danger" : "ph-item ph-item-slim"}
      disabled={disabled}
      onClick={() => {
        feel("tap");
        onOpen();
      }}
    >
      {RowIcon ? <RowIcon size={22} weight="bold" className="ph-item-icon" aria-hidden="true" /> : null}
      <Words label={label} line={line} whole={disabled || acts} />
      {value ? <span className="ph-item-value ph-cut">{value}</span> : null}
      {disabled || acts ? null : <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />}
    </button>
  );
}

export function SwitchRow({
  icon: RowIcon,
  lead,
  label,
  line,
  on,
  disabled,
  onChange,
}: {
  icon?: Icon;
  lead?: ReactNode;
  label: string;
  line?: string | null;
  on: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className="ph-item ph-item-slim"
      disabled={disabled}
      onClick={() => {
        feel("pick");
        onChange();
      }}
    >
      {lead}
      {RowIcon ? <RowIcon size={22} weight="bold" className="ph-item-icon" aria-hidden="true" /> : null}
      <Words label={label} line={line} />
      <span className="ph-switch" data-on={on} aria-hidden="true" />
    </button>
  );
}

export function ChoiceRow({
  lead,
  label,
  line,
  end,
  chosen,
  disabled,
  onPick,
}: {
  lead?: ReactNode;
  label: ReactNode;
  line?: ReactNode;
  end?: ReactNode;
  chosen: boolean;
  disabled?: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={chosen}
      className="ph-item ph-item-slim"
      disabled={disabled}
      onClick={() => {
        feel("pick");
        onPick();
      }}
    >
      {lead}
      <Words label={label} line={line} />
      {end}
      {chosen ? <CheckIcon size={20} weight="bold" className="ph-chosen" aria-hidden="true" /> : null}
    </button>
  );
}
