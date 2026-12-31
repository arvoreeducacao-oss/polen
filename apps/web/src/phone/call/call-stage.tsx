import { CaretDownIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { Comb, type CombPhase } from "./comb.tsx";
import "./call.css";

export function CallStage({
  phase,
  under,
  crowded,
  onLeave,
  children,
}: {
  phase: CombPhase;
  under?: ReactNode;
  crowded?: boolean;
  onLeave?: () => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <main className="main ph-screen ph-call" data-crowded={crowded || undefined}>
      <header className="ph-call-top">
        {onLeave ? (
          <button type="button" className="ph-hit" aria-label={t("phoneScreens.call.minimize")} onClick={onLeave}>
            <CaretDownIcon size={26} weight="bold" aria-hidden="true" />
          </button>
        ) : null}
        <h1 className="ph-cut">{t("phone.agentCall.title")}</h1>
        <p className="ph-call-time">{under}</p>
      </header>
      <div className="ph-call-comb">
        <Comb phase={phase} />
      </div>
      {children}
    </main>
  );
}
