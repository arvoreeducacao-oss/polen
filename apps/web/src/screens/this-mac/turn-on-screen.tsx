import { LaptopIcon } from "../../components/icons.tsx";
import { useState } from "react";
import { EmptyState } from "../../components/states.tsx";
import { request } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { windowOpenHref } from "./unreachable-screen.tsx";

export function TurnOnScreen() {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "working" | "failed">("idle");
  const next = windowOpenHref(window.location.search);
  const turnOn = async () => {
    setState("working");
    try {
      await request("/api/executor", { method: "PUT", body: JSON.stringify({ enabled: true }) });
      window.location.assign(next);
    } catch {
      setState("failed");
    }
  };
  return (
    <main className="main" style={{ minHeight: "100dvh" }}>
      <EmptyState icon={<LaptopIcon size={24} />} title={t("executor.offer.title")}>
        <p className="sub2">{t("executor.offer.body")}</p>
        <div className="row" style={{ gap: 8, justifyContent: "center", marginTop: 16 }}>
          <a className="btn" href={next}>
            {t("executor.offer.later")}
          </a>
          <button type="button" className="btn p" disabled={state === "working"} onClick={() => void turnOn()}>
            {t("executor.offer.turnOn")}
          </button>
        </div>
        {state === "failed" ? (
          <p className="help err" role="alert">
            {t("executor.offer.failed")}
          </p>
        ) : null}
      </EmptyState>
    </main>
  );
}
