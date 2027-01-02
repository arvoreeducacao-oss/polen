import { HourglassMediumIcon } from "../../components/icons.tsx";
import type { Connection, Message, ModelOption } from "@polen/shared";
import { formatReset, useI18n } from "../../lib/i18n.tsx";
import { useCompanyMe } from "../company/queries.ts";
import { limitResetsAt } from "./limit.ts";

export function useLimitWords(message: Message, failed: Connection | undefined): { from: string; resets: string } {
  const { t, locale } = useI18n();
  const company = useCompanyMe();
  const notice = message.parts.find((part) => part.type === "notice" && part.code === "limit_reached");
  const from = notice?.type === "notice" ? (notice.fromLabel ?? "") : (message.connectionLabel ?? "");
  const resetsAt = limitResetsAt(
    notice?.type === "notice" ? notice.resetsAt : null,
    failed,
    company.data?.limit.resetsAt ?? null,
  );
  const timeZone = failed?.kind === "company" ? company.data?.company.timeZone : undefined;
  const resets = resetsAt ? t("chat.limitResetsAt", { time: formatReset(locale, resetsAt, undefined, timeZone) }) : "";
  return { from, resets };
}

export function LimitNotice({
  message,
  fallbacks,
  failed,
  onContinue,
  hint = null,
}: {
  message: Message;
  fallbacks: ModelOption[];
  failed: Connection | undefined;
  onContinue: (option: ModelOption | null) => void;
  hint?: string | null;
}) {
  const { t } = useI18n();
  const { from, resets } = useLimitWords(message, failed);
  return (
    <div className="notice" style={{ marginBottom: 10 }} role="status" data-el="plan-limit">
      <HourglassMediumIcon size={18} />
      <div style={{ flex: 1 }}>
        <div className="nt">{t("chat.limitTitle", { from })}</div>
        <div className="nx" style={{ fontSize: 13 }}>
          {resets ? `${resets} ` : ""}
          {fallbacks.length > 0 ? t("chat.limitBody") : t("chat.limitBodyNone")}
        </div>
        {hint ? (
          <div className="nx faint" style={{ fontSize: 13, marginTop: 6 }} data-el="link-company">
            {hint}
          </div>
        ) : null}
        {fallbacks.length > 0 ? (
          <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}>
            {fallbacks.slice(0, 2).map((option, index) => (
              <button
                key={`${option.connectionId}:${option.modelId}`}
                className={`btn sm${index === 0 ? " p" : ""}`}
                onClick={() => onContinue(option)}
              >
                {t("chat.continueWith", { model: option.label })}
              </button>
            ))}
            <button className="btn g sm" onClick={() => onContinue(null)}>
              {t("chat.alwaysSwitch")}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
