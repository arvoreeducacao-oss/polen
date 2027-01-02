import { DotsSixVerticalIcon } from "@phosphor-icons/react";
import { WarningCircleIcon } from "../../../components/icons.tsx";
import { useState, type KeyboardEvent } from "react";
import type { Connection } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ProviderLogo } from "../../../components/brand.tsx";
import { HelpTip } from "../../../components/help-tip.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { usePreferences, useSavePreferences } from "../../../lib/queries.ts";
import { moveItem, useConnectionOrder } from "./connection-order.ts";

export function FallbackCard({ connections }: { connections: Connection[] }) {
  const { t } = useI18n();
  const preferences = usePreferences();
  const savePreferences = useSavePreferences();
  const [dragging, setDragging] = useState<number | null>(null);
  const { list, draft, setDraft, commit, failed } = useConnectionOrder(connections);
  const autoSwitch = preferences.data?.autoSwitch ?? false;

  const onHandleKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = event.key === "ArrowUp" ? index - 1 : event.key === "ArrowDown" ? index + 1 : null;
    if (target === null || target < 0 || target >= list.length) return;
    event.preventDefault();
    commit(moveItem(list, index, target));
    requestAnimationFrame(() => document.getElementById(`fallback-handle-${target}`)?.focus());
  };

  return (
    <div className="card" style={{ padding: "14px 16px" }}>
      <div className="help-head">
        <h2 className="h2" style={{ fontSize: 13.5 }}>
          {t("usage.fallbackTitle")}
        </h2>
        <HelpTip label={t("common.helpAbout", { topic: t("usage.fallbackTitle") })}>
          <p>{autoSwitch ? t("usage.fallbackHelp") : t("usage.fallbackHelpOff")}</p>
        </HelpTip>
      </div>
      <div className="row" style={{ justifyContent: "space-between", margin: "10px 0", fontSize: 13 }}>
        <span id="auto-switch-label">{t("usage.switchOnItsOwn")}</span>
        <button
          className="tog"
          role="switch"
          aria-checked={autoSwitch}
          aria-labelledby="auto-switch-label"
          disabled={preferences.isLoading || savePreferences.isPending}
          onClick={() => savePreferences.mutate({ autoSwitch: !autoSwitch })}
        />
      </div>
      <ol style={{ listStyle: "none", margin: 0, padding: 0 }} aria-label={t("usage.fallbackOrder")}>
        {list.map((connection, index) => (
          <li
            key={connection.id}
            className={`row${dragging === index ? " dragging" : ""}`}
            style={{ gap: 10, padding: "7px 0", fontSize: 13 }}
            draggable
            onDragStart={(event) => {
              setDragging(index);
              event.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(event) => {
              event.preventDefault();
              if (dragging === null || dragging === index) return;
              setDraft(moveItem(list, dragging, index));
              setDragging(index);
            }}
            onDragEnd={() => {
              setDragging(null);
              if (draft) commit(draft);
            }}
          >
            <button
              id={`fallback-handle-${index}`}
              className="drag-handle"
              aria-label={t("usage.moveInOrder", { name: connection.label, position: index + 1 })}
              onKeyDown={(event) => onHandleKey(event, index)}
            >
              <DotsSixVerticalIcon size={16} />
            </button>
            <span className="faint mono" style={{ width: 12 }}>
              {index + 1}
            </span>
            <ProviderLogo provider={connection.provider} />
            <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {connection.label}
            </span>
            <span className={`tag ${connection.kind}`}>{t(`kind.${connection.kind}` as MessageKey)}</span>
          </li>
        ))}
      </ol>
      {failed ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("prefs.saveFailed")}
        </div>
      ) : null}
    </div>
  );
}
