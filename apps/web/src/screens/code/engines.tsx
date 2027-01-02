import { CaretDownIcon } from "@phosphor-icons/react";
import { CpuIcon, LockSimpleIcon } from "../../components/icons.tsx";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  codeEngineOrder,
  enginesForConnection,
  isAuto,
  modelDisplayName,
  type CodeEngine,
  type Connection,
  type ModelOption,
  type ModelSelection,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ProviderLogo, modelLogo } from "../../components/brand.tsx";
import {
  ModelMenuGroups,
  ModelMenuSearch,
  matchesModelSearch,
  modelMenuStyle,
  type ModelMenuGroup,
} from "../../components/model-menu.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useModels } from "../../lib/queries.ts";
import { useCompanyCode } from "./company-code.ts";
import { insideRoot } from "../../components/floating-place.ts";
import { Floating } from "../../components/floating.tsx";

export const engineOrder: CodeEngine[] = codeEngineOrder;

export function EngineLogo({ engine, size = 18 }: { engine: CodeEngine; size?: number }) {
  if (engine === "claude_code") return <ProviderLogo provider="claude_code" size={size} />;
  if (engine === "codex") return <ProviderLogo provider="codex" size={size} />;
  return <CpuIcon size={size - 2} />;
}

export function engineKey(engine: CodeEngine): MessageKey {
  return `code.engine.${engine}` as MessageKey;
}

export type EngineGroup = { engine: CodeEngine; options: { option: ModelOption; connection: Connection }[] };

export function groupByEngine(models: ModelOption[], connections: Connection[]): EngineGroup[] {
  return engineOrder.map((engine) => ({
    engine,
    options: models.flatMap((option) => {
      const connection = connections.find((item) => item.id === option.connectionId);
      if (!connection || connection.status === "error") return [];
      return enginesForConnection(connection).includes(engine) ? [{ option, connection }] : [];
    }),
  }));
}

export function preferredOption(group: EngineGroup | undefined): ModelSelection | null {
  if (!group) return null;
  const chosen = group.options.find((item) => item.option.recommended) ?? group.options[0];
  return chosen ? { connectionId: chosen.option.connectionId, modelId: chosen.option.modelId } : null;
}

export function useEngineGroups() {
  const models = useModels();
  const groups = useMemo(() => groupByEngine(models.data?.models ?? [], models.data?.connections ?? []), [models.data]);
  return { groups, models };
}

export function selectionInfo(groups: EngineGroup[], selection: ModelSelection | null, engine?: CodeEngine | null) {
  const ordered = engine
    ? [...groups].sort((a, b) => Number(b.engine === engine) - Number(a.engine === engine))
    : groups;
  for (const group of ordered) {
    const found = group.options.find(
      (item) => item.option.connectionId === selection?.connectionId && item.option.modelId === selection?.modelId,
    );
    if (found) return { engine: group.engine, option: found.option, connection: found.connection };
  }
  return null;
}

export function CodeModelPicker({
  value,
  engine = null,
  onChange,
  supported,
  variant = "model",
  placement = "up",
  title,
  footer,
}: {
  value: ModelSelection | null;
  engine?: CodeEngine | null;
  onChange: (selection: ModelSelection, engine: CodeEngine) => void;
  supported: (engine: CodeEngine) => boolean;
  variant?: "model" | "engine" | "who";
  placement?: "up" | "down";
  title?: string;
  footer?: ReactNode;
}) {
  const { t } = useI18n();
  const { groups } = useEngineGroups();
  const company = useCompanyCode();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const current = selectionInfo(groups, value, engine);
  const unchosenLabel = isAuto(value) ? t("picker.auto") : t("code.home.chooseEngine");
  const currentBlocked = current ? company.engineBlocked(current.engine) : false;
  const currentIcon = (size: number, cpuSize = size) =>
    currentBlocked ? (
      <LockSimpleIcon size={size - 2} aria-label={t("code.company.blocked")} />
    ) : current ? (
      <EngineLogo engine={current.engine} size={size} />
    ) : (
      <CpuIcon size={cpuSize} />
    );

  const menuGroups: ModelMenuGroup[] = groups.flatMap((group) => {
    const blocked = company.engineBlocked(group.engine);
    const usable = !blocked && supported(group.engine) && group.options.length > 0;
    const rows = usable
      ? group.options
          .filter(({ option, connection }) => matchesModelSearch(option, search, connection.label))
          .map(({ option, connection }) => ({
            key: `${group.engine}:${option.connectionId}:${option.modelId}`,
            option,
            connection,
            detail: connection.label,
            selected:
              value?.connectionId === option.connectionId &&
              value?.modelId === option.modelId &&
              current?.engine === group.engine,
            onPick: () => {
              onChange({ connectionId: option.connectionId, modelId: option.modelId }, group.engine);
              setOpen(false);
            },
          }))
      : [];
    if (search.trim() && rows.length === 0) return [];
    return [
      {
        key: group.engine,
        icon: <EngineLogo engine={group.engine} size={16} />,
        title: t(engineKey(group.engine)),
        muted: !usable,
        note: blocked ? (
          <span className="code-menu-lock">
            <LockSimpleIcon size={12} />
            {t("code.company.blocked")}
          </span>
        ) : !supported(group.engine) ? (
          t("code.engine.notYet")
        ) : group.options.length === 0 ? (
          t("code.engine.notConnected")
        ) : null,
        rows,
      },
    ];
  });

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (root.current && !insideRoot(root.current, event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div ref={root} className={variant === "engine" ? undefined : "model-wrap"} style={{ position: "relative" }}>
      {variant === "who" ? (
        <button
          type="button"
          className={`model${open ? " on" : ""}`}
          aria-haspopup="menu"
          aria-expanded={open}
          data-el="who-works"
          onClick={() => setOpen(!open)}
        >
          {currentIcon(16)}
          <span className="model-label">{current ? t(engineKey(current.engine)) : unchosenLabel}</span>
          {current ? (
            <span className="src">
              {current.engine === "moss_agent"
                ? modelDisplayName(current.option.label, current.option.modelId)
                : current.connection.label}
            </span>
          ) : null}
          <CaretDownIcon size={12} weight="bold" className="model-caret" />
        </button>
      ) : variant === "engine" ? (
        <button type="button" className="chip" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
          {currentIcon(18, 16)}
          {current ? t(engineKey(current.engine)) : unchosenLabel}
          {current ? (
            <span className="faint">
              {current.engine === "moss_agent"
                ? modelDisplayName(current.option.label, current.option.modelId)
                : current.connection.label}
            </span>
          ) : null}
          <CaretDownIcon size={12} className="faint" />
        </button>
      ) : (
        <button
          type="button"
          className="model"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {currentBlocked ? (
            <LockSimpleIcon size={14} aria-label={t("code.company.blocked")} />
          ) : current ? (
            <ProviderLogo provider={modelLogo(current.option.modelId, current.connection.provider)} size={16} />
          ) : null}
          <span className="model-label" title={current?.option.modelId}>
            {current ? modelDisplayName(current.option.label, current.option.modelId) : unchosenLabel}
          </span>
          {current ? <span className="src">{current.connection.label}</span> : null}
          <CaretDownIcon size={12} weight="bold" className="model-caret" />
        </button>
      )}
      {open ? (
        <Floating
          anchor={root}
          side={placement === "up" ? "top" : "bottom"}
          align={placement !== "up" && variant === "engine" ? "start" : "end"}
          offset={variant === "engine" ? 4 : 6}
          className="pop"
          role="listbox"
          style={modelMenuStyle(520)}
        >
          {title ? <div className="code-who-title">{title}</div> : null}
          <ModelMenuSearch value={search} onChange={setSearch} />
          <div className="model-menu-list">
            {menuGroups.length === 0 ? <div className="sub2 model-menu-empty">{t("picker.noModels")}</div> : null}
            <ModelMenuGroups groups={menuGroups} />
          </div>
          {footer ? <div className="code-who-foot">{footer}</div> : null}
        </Floating>
      ) : null}
    </div>
  );
}
