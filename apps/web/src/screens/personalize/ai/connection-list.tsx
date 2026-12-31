import { CircleNotchIcon, DotsThreeIcon } from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { formatUsd, type Connection, type ModelOption, type UsageReport } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ProviderLogo } from "../../../components/brand.tsx";
import { api } from "../../../lib/api.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { useRefreshAi } from "../../../lib/queries.ts";
import {
  isToday,
  planApps,
  resetDay,
  resetHour,
  resetTime,
  usedPercent,
  windowLabel,
  type ConnectionUsage,
} from "./connection-use.ts";
import { SpendLimitDialog } from "./spend-limit-dialog.tsx";
import { insideRoot } from "../../../components/floating-place.ts";
import { Floating } from "../../../components/floating.tsx";

function Meter({ percent }: { percent: number }) {
  const { t } = useI18n();
  return (
    <div style={{ textAlign: "right" }}>
      <div className={`meter${percent >= 80 ? " w" : ""}`} aria-hidden="true">
        <b style={{ width: `${percent}%` }} />
      </div>
      <div className="faint" style={{ fontSize: 11.5, marginTop: 4 }}>
        {t("usage.percentUsed", { percent })}
      </div>
    </div>
  );
}

function RowMenu({ connection, onLimit }: { connection: Connection; onLimit: () => void }) {
  const { t } = useI18n();
  const refresh = useRefreshAi();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const check = useMutation({ mutationFn: () => api.checkConnection(connection.id), onSettled: refresh });
  const remove = useMutation({ mutationFn: () => api.removeConnection(connection.id), onSettled: refresh });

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

  return (
    <div ref={box} style={{ position: "relative" }}>
      <button
        className="ib"
        style={{ width: 28, height: 28 }}
        aria-label={t("usage.moreFor", { name: connection.label })}
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value);
          setConfirming(false);
        }}
      >
        {check.isPending || remove.isPending ? (
          <CircleNotchIcon size={16} className="spin" />
        ) : (
          <DotsThreeIcon size={18} />
        )}
      </button>
      {open ? (
        <Floating anchor={box} side="bottom" align="end" className="pop" role="menu" style={{ width: 210, padding: 6 }}>
          <button
            role="menuitem"
            className="menu-row"
            style={{ paddingLeft: 10 }}
            onClick={() => {
              setOpen(false);
              check.mutate();
            }}
          >
            {t("connect.checkAgain")}
          </button>
          {connection.kind === "api_key" ? (
            <button
              role="menuitem"
              className="menu-row"
              style={{ paddingLeft: 10 }}
              onClick={() => {
                setOpen(false);
                onLimit();
              }}
            >
              {t("usage.setKeyLimit")}
            </button>
          ) : null}
          <div className="divider" style={{ margin: "4px 0" }} />
          <button
            role="menuitem"
            className="menu-row btn danger"
            style={{ paddingLeft: 10, justifyContent: "flex-start", border: 0, height: "auto" }}
            onClick={() => {
              if (!confirming) {
                setConfirming(true);
                return;
              }
              setOpen(false);
              remove.mutate();
            }}
          >
            {confirming ? t("usage.removeConfirm", { name: connection.label }) : t("common.remove")}
          </button>
        </Floating>
      ) : null}
    </div>
  );
}

function ConnectionRow({
  connection,
  usage,
  modelCount,
  keysBlocked,
}: {
  connection: Connection;
  usage: ConnectionUsage | undefined;
  modelCount: number;
  keysBlocked: boolean;
}) {
  const { t, plural, locale } = useI18n();
  const [limitOpen, setLimitOpen] = useState(false);
  const percent = usedPercent(connection, usage);
  let description: string;

  if (connection.status === "error") {
    description = t(`connectError.${connection.errorCode ?? "unknown"}` as MessageKey);
  } else if (connection.kind === "plan") {
    const through = t("usage.through", { app: planApps[connection.provider] ?? connection.label });
    const resetsAt = resetTime(connection);
    const window = t(windowLabel(connection.usageWindow?.window));
    const resets = resetsAt
      ? isToday(resetsAt)
        ? t("usage.resetsAt", { window, time: resetHour(locale, resetsAt) })
        : t("usage.resetsOn", { window, day: resetDay(locale, resetsAt) })
      : null;
    const limited = connection.status === "limited" ? t("usage.limitedNow") : null;
    description = [through, limited, resets].filter(Boolean).join(" ");
  } else if (connection.kind === "api_key") {
    const spent = formatUsd(usage?.costMicros ?? 0);
    description =
      usage?.limitMicros !== null && usage?.limitMicros !== undefined
        ? t("usage.keySpend", { spent, limit: formatUsd(usage.limitMicros) })
        : t("usage.keySpendNoLimit", { spent });
  } else {
    description = plural("usage.localModels", modelCount);
  }

  return (
    <div className="li">
      <ProviderLogo provider={connection.provider} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="row" style={{ gap: 8 }}>
          <span className="tt">{connection.label}</span>
          <span className={`tag ${connection.kind}`}>{t(`kind.${connection.kind}` as MessageKey)}</span>
          {usage?.state === "blocked" || (connection.kind === "api_key" && keysBlocked) ? (
            <span className="tag warn">{t("usage.blockedTag")}</span>
          ) : null}
        </div>
        <div className={`dd${connection.status === "error" ? " help err" : ""}`} style={{ marginTop: 0 }}>
          {description}
        </div>
      </div>
      {percent !== null ? <Meter percent={percent} /> : null}
      <RowMenu connection={connection} onLimit={() => setLimitOpen(true)} />
      {limitOpen ? (
        <SpendLimitDialog
          title={t("usage.keyLimitTitle", { name: connection.label })}
          help={t("usage.keyLimitHelp")}
          initialMicros={usage?.limitMicros ?? null}
          connectionId={connection.id}
          onClose={() => setLimitOpen(false)}
        />
      ) : null}
    </div>
  );
}

export function ConnectionList({
  connections,
  report,
  models,
}: {
  connections: Connection[];
  report: UsageReport | undefined;
  models: ModelOption[];
}) {
  return (
    <div className="card list">
      {connections.map((connection) => (
        <ConnectionRow
          key={connection.id}
          connection={connection}
          usage={report?.connections.find((item) => item.connectionId === connection.id)}
          modelCount={models.filter((model) => model.connectionId === connection.id).length}
          keysBlocked={report?.keys.state === "blocked"}
        />
      ))}
    </div>
  );
}
