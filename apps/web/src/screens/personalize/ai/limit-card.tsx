import { CircleNotchIcon } from "@phosphor-icons/react";
import { CheckCircleIcon, CoinsIcon, WarningCircleIcon } from "../../../components/icons.tsx";
import { useState } from "react";
import { formatUsd, type UsageReport } from "@polen/shared";
import { HelpTip } from "../../../components/help-tip.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { browserTimeZone, dollarsToMicros, microsToDollars, useSaveSpendLimits } from "../api.ts";

function LimitField({ initialMicros }: { initialMicros: number | null }) {
  const { t } = useI18n();
  const save = useSaveSpendLimits();
  const [value, setValue] = useState(microsToDollars(initialMicros));
  const commit = () => {
    const micros = dollarsToMicros(value);
    if (micros === initialMicros) return;
    save.mutate({ monthlyMicros: micros, timeZone: browserTimeZone() });
  };
  return (
    <>
      <div className="row" style={{ marginTop: 10, gap: 8 }}>
        <div className={`field num${save.isError ? " err" : ""}`} style={{ width: 150 }}>
          <span className="faint">$</span>
          <input
            inputMode="decimal"
            aria-label={t("usage.keysLimitTitle")}
            placeholder={t("usage.noLimit")}
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              if (!save.isIdle) save.reset();
            }}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
          {save.isPending ? <CircleNotchIcon size={14} className="spin faint" /> : null}
          {save.isSuccess ? <CheckCircleIcon size={14} className="accent" aria-label={t("prefs.saved")} /> : null}
        </div>
        <span className="faint" style={{ fontSize: 12.5 }}>
          {t("usage.allKeysTogether")}
        </span>
      </div>
      {save.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("prefs.saveFailed")}
        </div>
      ) : null}
    </>
  );
}

export function LimitCard({ keys }: { keys: UsageReport["keys"] | undefined }) {
  const { t } = useI18n();
  const limit = keys?.limitMicros ?? null;
  const percent = keys && limit ? Math.min(100, Math.round((keys.spentMicros / limit) * 100)) : limit === 0 ? 100 : 0;
  return (
    <div className="card" style={{ padding: "14px 16px" }}>
      <div className="help-head">
        <h2 className="h2" style={{ fontSize: 13.5 }}>
          {t("usage.keysLimitTitle")}
        </h2>
        <HelpTip label={t("common.helpAbout", { topic: t("usage.keysLimitTitle") })}>
          <p>{t("usage.keysLimitHelp")}</p>
        </HelpTip>
      </div>
      {keys ? <LimitField key={String(limit)} initialMicros={limit} /> : null}
      {keys && limit !== null ? (
        <div style={{ marginTop: 12 }}>
          <div className={`meter${percent >= 80 ? " w" : ""}`} style={{ width: "100%" }} aria-hidden="true">
            <b style={{ width: `${percent}%` }} />
          </div>
          <div className="faint" style={{ fontSize: 12, marginTop: 6 }}>
            {t("usage.keysSpentOf", { spent: formatUsd(keys.spentMicros), limit: formatUsd(limit) })}
          </div>
        </div>
      ) : null}
      {keys?.state === "warning" || keys?.state === "blocked" ? (
        <div className={`notice${keys.state === "blocked" ? " error" : ""}`} style={{ marginTop: 12 }} role="status">
          <CoinsIcon size={18} />
          <div className="nx" style={{ fontSize: 13 }}>
            {keys.state === "blocked" ? t("usage.keysBlocked") : t("usage.keysWarning")}
          </div>
        </div>
      ) : null}
    </div>
  );
}
