import { CaretDownIcon, CheckIcon } from "@phosphor-icons/react";
import { SparkleIcon } from "./icons.tsx";
import { useCallback, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  autoSelection,
  isAuto,
  modelDisplayName,
  modelTier,
  type Connection,
  type Effort,
  type ModelOption,
  type ModelSelection,
} from "@polen/shared";
import { useI18n } from "../lib/i18n.tsx";
import { useModels } from "../lib/queries.ts";
import { ProviderLogo, modelLogo } from "./brand.tsx";
import {
  ModelMenuGroups,
  ModelMenuSearch,
  matchesModelSearch,
  modelMenuGutter,
  modelMenuStyle,
  modelMenuWidth,
} from "./model-menu.tsx";
import { useDismiss, usePresence } from "./presence.ts";
import { Floating } from "./floating.tsx";

export type PickerValue = { model: ModelSelection | null; effort: Effort | null; compareWith: ModelSelection | null };

export function popoverShift(anchorRight: number, viewportWidth: number): number {
  const width = Math.min(modelMenuWidth, viewportWidth - modelMenuGutter * 2);
  const needed = modelMenuGutter + width - anchorRight;
  const room = viewportWidth - modelMenuGutter - anchorRight;
  return Math.max(0, Math.min(needed, room));
}

export function modelLabel(models: ModelOption[], connections: Connection[], selection: ModelSelection | null) {
  const model = models.find(
    (item) => item.connectionId === selection?.connectionId && item.modelId === selection?.modelId,
  );
  const connection = connections.find((item) => item.id === selection?.connectionId);
  return { model, connection };
}

export function defaultSelection(models: ModelOption[]): ModelSelection | null {
  const chosen = models.find((model) => model.recommended) ?? models[0];
  return chosen ? { connectionId: chosen.connectionId, modelId: chosen.modelId } : null;
}

export function connectionNote(t: ReturnType<typeof useI18n>["t"], connection: Connection): string {
  if (connection.status === "limited") return t("picker.limited");
  const window = connection.usageWindow;
  if (connection.kind === "plan" && window && window.utilization !== null) {
    const windowLabel =
      window.window === "seven_day"
        ? t("picker.window.seven_day")
        : window.window === "five_hour"
          ? t("picker.window.five_hour")
          : t("picker.window.other");
    return t("picker.windowUsed", { percent: Math.round(window.utilization * 100), window: windowLabel });
  }
  return "";
}

export function ModelPicker({
  value,
  onChange,
  compact = false,
}: {
  value: PickerValue;
  onChange: (value: PickerValue) => void;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const models = useModels();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [comparing, setComparing] = useState(false);
  const [placement, setPlacement] = useState<{ up: boolean; room: number; shift: number }>({
    up: true,
    room: 520,
    shift: 0,
  });
  const root = useRef<HTMLDivElement>(null);
  const all = useMemo(() => models.data?.models ?? [], [models.data]);
  const connections = useMemo(() => models.data?.connections ?? [], [models.data]);
  const { model, connection } = modelLabel(all, connections, value.model);
  const compareTarget = modelLabel(all, connections, value.compareWith);

  const menu = usePresence(open);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, root, close);

  const filtered = all.filter((item) => matchesModelSearch(item, search));
  const groups = connections
    .map((item) => ({ connection: item, models: filtered.filter((option) => option.connectionId === item.id) }))
    .filter((group) => group.models.length > 0);

  const pick = (option: ModelOption) => {
    const selection = { connectionId: option.connectionId, modelId: option.modelId };
    if (comparing) {
      onChange({ ...value, compareWith: selection });
      setComparing(false);
      setOpen(false);
      return;
    }
    const effort = value.effort && option.efforts.includes(value.effort) ? value.effort : null;
    onChange({ ...value, model: selection, effort });
    setOpen(false);
  };

  const auto = isAuto(value.model);
  const nameOf = (option: ModelOption) => modelDisplayName(option.label, option.modelId);
  const label = auto
    ? t("picker.auto")
    : model
      ? `${nameOf(model)}${compareTarget.model ? ` + ${nameOf(compareTarget.model)}` : ""}`
      : t("picker.noModels");
  const choosing = !auto && !model && (models.data === undefined || (value.model === null && all.length > 0));
  const source = compareTarget.model ? "" : (connection?.label ?? "");

  return (
    <div ref={root} className="model-wrap">
      <button
        className="model"
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const above = rect.top - 16;
          const below = window.innerHeight - rect.bottom - 16;
          const shift = popoverShift(rect.right, window.innerWidth);
          setPlacement(above >= below ? { up: true, room: above, shift } : { up: false, room: below, shift });
          setOpen((current) => !current);
        }}
      >
        {auto ? <SparkleIcon size={16} weight="bold" /> : null}
        {connection ? (
          <ProviderLogo
            provider={model ? modelLogo(model.modelId, connection.provider) : connection.provider}
            size={16}
          />
        ) : null}
        {choosing ? (
          <span className="skeleton model-label-skeleton" role="status" aria-label={t("common.loading")} />
        ) : (
          <span className="model-label" title={model && !auto ? model.modelId : undefined}>
            {label}
          </span>
        )}
        {!compact && source ? <span className="src">{source}</span> : null}
        <CaretDownIcon size={12} weight="bold" className="model-caret" />
      </button>
      {menu.mounted ? (
        <Floating
          anchor={root}
          side={placement.up ? "top" : "bottom"}
          align="end"
          offset={6}
          className="pop"
          state={menu.state}
          style={modelMenuStyle(placement.room)}
          role="listbox"
        >
          <ModelMenuSearch value={search} onChange={setSearch} />
          {comparing ? (
            <div className="help" style={{ padding: "0 8px 6px" }}>
              {t("picker.compare")}
            </div>
          ) : null}
          <div className="model-menu-list">
            {!comparing && groups.length > 0 && !search ? (
              <>
                <button
                  className={`menu-row${auto ? " on" : ""}`}
                  style={{ paddingLeft: 8 }}
                  role="option"
                  aria-selected={auto}
                  onClick={() => {
                    onChange({ ...value, model: { ...autoSelection }, compareWith: null });
                    setOpen(false);
                  }}
                >
                  <SparkleIcon size={16} weight="bold" />
                  <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
                    <span style={{ fontWeight: 500 }}>{t("picker.auto")}</span>
                    <span className="faint" style={{ fontSize: 12 }}>
                      {t("picker.autoHelp")}
                    </span>
                  </span>
                  <span className="sp" />
                  {auto ? <CheckIcon size={16} className="accent" /> : <span style={{ width: 16 }} />}
                </button>
                <div className="divider" />
              </>
            ) : null}
            {groups.length === 0 ? (
              <div className="sub2" style={{ padding: 12 }}>
                {t("picker.noModels")}
              </div>
            ) : null}
            <ModelMenuGroups
              groups={groups.map((group) => ({
                key: group.connection.id,
                icon: <ProviderLogo provider={group.connection.provider} />,
                title: group.connection.label,
                tag: <span className={`tag ${group.connection.kind}`}>{t(`kind.${group.connection.kind}`)}</span>,
                note: connectionNote(t, group.connection),
                rows: group.models.map((option) => {
                  const kind = modelTier(option.modelId);
                  return {
                    key: `${option.connectionId}:${option.modelId}`,
                    option,
                    connection: group.connection,
                    detail: kind ? t(`picker.${kind}`) : null,
                    selected: comparing
                      ? value.compareWith?.connectionId === option.connectionId &&
                        value.compareWith.modelId === option.modelId
                      : value.model?.connectionId === option.connectionId && value.model.modelId === option.modelId,
                    disabled: group.connection.status === "limited",
                    onPick: () => pick(option),
                  };
                }),
              }))}
            />
          </div>
          <div className="divider" />
          <div className="row" style={{ padding: "6px 8px", justifyContent: "space-between" }}>
            <span style={{ fontSize: 12.5 }}>{t("picker.compare")}</span>
            <button
              className="tog"
              role="switch"
              aria-checked={Boolean(value.compareWith) || comparing}
              aria-label={t("picker.compare")}
              onClick={() => {
                if (value.compareWith) onChange({ ...value, compareWith: null });
                else setComparing((current) => !current);
              }}
            />
          </div>
          <div className="row" style={{ padding: "2px 8px 4px" }}>
            <Link to="/connect" className="btn g sm" style={{ paddingLeft: 0 }} onClick={() => setOpen(false)}>
              {t("picker.manage")}
            </Link>
          </div>
        </Floating>
      ) : null}
    </div>
  );
}
