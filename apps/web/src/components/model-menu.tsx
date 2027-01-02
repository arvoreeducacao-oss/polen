import { CheckIcon } from "@phosphor-icons/react";
import { SearchIcon } from "./icons.tsx";
import type { CSSProperties, ReactNode } from "react";
import { formatUsd, modelDisplayName, type Connection, type ModelOption } from "@polen/shared";
import { useI18n } from "../lib/i18n.tsx";
import { ProviderLogo, modelLogo } from "./brand.tsx";

const typicalInputTokens = 3000;
const typicalOutputTokens = 600;
export const modelMenuWidth = 440;
export const modelMenuGutter = 16;

export function modelMenuStyle(room: number): CSSProperties {
  return {
    maxHeight: Math.max(240, room - 8),
    overflowY: "auto",
    overscrollBehaviorY: "none",
    width: modelMenuWidth,
    maxWidth: `calc(100vw - ${modelMenuGutter * 2}px)`,
    padding: 8,
  };
}

export function matchesModelSearch(option: ModelOption, query: string, extra = ""): boolean {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return true;
  return `${modelDisplayName(option.label, option.modelId)} ${option.label} ${option.modelId} ${extra}`
    .toLowerCase()
    .includes(wanted);
}

export function usePriceText() {
  const { t } = useI18n();
  return (option: ModelOption, connection: Connection) => {
    if (connection.kind === "plan") return t("picker.planWindow");
    if (connection.kind === "local") return t("picker.local");
    if (option.inputPerMillionUsd === null || option.outputPerMillionUsd === null) return t("picker.unknownCost");
    const micros = Math.round(
      typicalInputTokens * option.inputPerMillionUsd + typicalOutputTokens * option.outputPerMillionUsd,
    );
    return t("picker.perMessage", { cost: formatUsd(micros) });
  };
}

export type ModelMenuRow = {
  key: string;
  option: ModelOption;
  connection: Connection;
  detail?: string | null;
  selected: boolean;
  disabled?: boolean;
  onPick: () => void;
};

export type ModelMenuGroup = {
  key: string;
  icon: ReactNode;
  title: string;
  tag?: ReactNode;
  note?: ReactNode;
  muted?: boolean;
  rows: ModelMenuRow[];
};

export function ModelMenuSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useI18n();
  return (
    <div className="field model-menu-search">
      <SearchIcon size={16} className="faint" />
      <input
        autoFocus
        placeholder={t("picker.search")}
        aria-label={t("picker.search")}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function ModelMenuRowButton({ row }: { row: ModelMenuRow }) {
  const price = usePriceText();
  const logo = modelLogo(row.option.modelId, row.connection.provider);
  return (
    <button
      className={`menu-row${row.selected ? " on" : ""}`}
      role="option"
      aria-selected={row.selected}
      disabled={row.disabled}
      onClick={row.onPick}
    >
      {logo !== row.connection.provider ? <ProviderLogo provider={logo} size={14} /> : null}
      <span className="model-menu-name" title={row.option.modelId}>
        {modelDisplayName(row.option.label, row.option.modelId)}
      </span>
      {row.detail ? <span className="faint model-menu-detail">{row.detail}</span> : null}
      <span className="sp" />
      <span className="faint model-menu-detail">{price(row.option, row.connection)}</span>
      {row.selected ? <CheckIcon size={16} className="accent" /> : <span className="model-menu-check" />}
    </button>
  );
}

export function ModelMenuGroups({ groups }: { groups: ModelMenuGroup[] }) {
  return (
    <>
      {groups.map((group, index) => (
        <div key={group.key} className={`model-menu-group${group.muted ? " muted" : ""}`}>
          {index > 0 ? <div className="divider" /> : null}
          <div className="row model-menu-head">
            <span className="row model-menu-title">
              {group.icon}
              {group.title}
            </span>
            {group.tag}
            <span className="sp" />
            {group.note ? <span className="faint model-menu-note">{group.note}</span> : null}
          </div>
          {group.rows.map((row) => (
            <ModelMenuRowButton key={row.key} row={row} />
          ))}
        </div>
      ))}
    </>
  );
}
