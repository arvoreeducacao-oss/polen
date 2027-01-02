import { ArrowClockwiseIcon } from "../components/icons.tsx";
import { useState } from "react";
import { ComputerStatusView } from "../components/computer-status.tsx";
import { checkComputer } from "../lib/computer.ts";
import { useComputerStatus, useComputerUpdate } from "../lib/computer-update.ts";
import { useI18n } from "../lib/i18n.tsx";
import { feel } from "./touch.ts";

function TryComputer() {
  const { t } = useI18n();
  const [checking, setChecking] = useState(false);
  return (
    <div className="ph-note" role="alert">
      <h3 className="ph-item-title">{t("computer.unavailable.title")}</h3>
      <p>{t("computer.unavailable.help")}</p>
      <button
        type="button"
        className="ph-bt"
        disabled={checking}
        onClick={() => {
          feel("tap");
          setChecking(true);
          void checkComputer().finally(() => setChecking(false));
        }}
      >
        <ArrowClockwiseIcon size={18} weight="bold" aria-hidden="true" />
        {t("computer.tryNow")}
      </button>
    </div>
  );
}

export function ComputerNote() {
  const status = useComputerStatus();
  if (status === "ready") return null;
  if (status === "unavailable") return <TryComputer />;
  return (
    <div className="ph-notice">
      <ComputerStatusView status={status} />
    </div>
  );
}

export function NewVersionNote() {
  const { t } = useI18n();
  const { outdated, busy, update, dismiss } = useComputerUpdate();
  if (!outdated) return null;
  return (
    <div className="ph-note" role="status">
      <h3 className="ph-item-title">{t("computer.update.title")}</h3>
      <p>{t("computer.update.help")}</p>
      <div className="ph-pair">
        <button type="button" className="ph-bt wide" onClick={dismiss}>
          {t("computer.update.dismiss")}
        </button>
        <button
          type="button"
          className="ph-bt go wide"
          disabled={busy}
          onClick={() => {
            feel("tap");
            update();
          }}
        >
          {t("computer.update.action")}
        </button>
      </div>
    </div>
  );
}
