import { CircleNotchIcon } from "@phosphor-icons/react";
import { useEffect, useId, useRef } from "react";
import { RastroSeal } from "../../components/rastro.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import type { PushState } from "../approvals/push-switch.tsx";

export function NotificationsIntro({
  state,
  onTurnOn,
  onLater,
}: {
  state: PushState;
  onTurnOn: () => void;
  onLater: () => void;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const leadId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const working = state === "working";

  useEffect(() => {
    panel.current?.focus();
  }, []);

  return (
    <div className="dialog-scrim phone-sheet-scrim" data-state="open">
      <div
        ref={panel}
        className="phone-sheet phone-push"
        data-state="open"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={leadId}
        tabIndex={-1}
      >
        <span className="phone-sheet-grip" aria-hidden="true" />
        <div className="phone-sheet-head">
          <RastroSeal size={48} radius={14} />
          <div className="phone-sheet-heading">
            <h2 id={titleId}>{t("phone.push.title")}</h2>
            <p id={leadId}>{t("phone.push.lead")}</p>
          </div>
        </div>
        {state === "failed" ? (
          <p className="help err phone-push-error" role="alert">
            {t("approvals.push.failed")}
          </p>
        ) : null}
        <div className="phone-sheet-actions">
          <button type="button" className="btn" disabled={working} onClick={onLater}>
            {t("phone.push.later")}
          </button>
          <button type="button" className="btn p" disabled={working} onClick={onTurnOn}>
            {working ? <CircleNotchIcon size={16} className="spin" /> : null}
            {t("phone.push.turnOn")}
          </button>
        </div>
      </div>
    </div>
  );
}
