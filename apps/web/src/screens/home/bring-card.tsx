import { XIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import type { DataSummary } from "@polen/shared";
import { ProviderLogo } from "../../components/brand.tsx";
import { request } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { emphasisParts } from "../personalize/memory/emphasis.ts";
import "../personalize/bring/bring.css";

const dismissedKey = "polen.bring.dismissed";

function wasDismissed(): boolean {
  try {
    return window.localStorage.getItem(dismissedKey) === "1";
  } catch {
    return false;
  }
}

export function useDataSummary(enabled = true) {
  return useQuery({
    queryKey: ["data-summary"],
    queryFn: async () => (await request<{ summary: DataSummary }>("/api/data/summary")).summary,
    enabled,
  });
}

export function BringCard() {
  const { t } = useI18n();
  const [dismissed, setDismissed] = useState(wasDismissed);
  const summary = useDataSummary(!dismissed);
  if (dismissed || !summary.data || summary.data.importedChats > 0) return null;
  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(dismissedKey, "1");
    } catch {
      return;
    }
  };
  return (
    <section className="home-bring" aria-labelledby="home-bring-title">
      <span className="home-bring-logos" aria-hidden="true">
        <span className="claude-tint">
          <ProviderLogo provider="claude_code" size={18} />
        </span>
        <ProviderLogo provider="openai" size={18} />
      </span>
      <div className="home-bring-text">
        <div className="home-bring-title" id="home-bring-title">
          {t("bring.home.title")}
        </div>
        <div className="home-bring-sub">
          {emphasisParts(t("bring.home.text")).map((part, index) =>
            part.strong ? <b key={index}>{part.text}</b> : <span key={index}>{part.text}</span>,
          )}
        </div>
      </div>
      <Link className="btn p" to="/import">
        {t("bring.title")}
      </Link>
      <button
        type="button"
        className="ib"
        aria-label={t("bring.home.dismiss")}
        title={t("bring.home.dismiss")}
        onClick={dismiss}
      >
        <XIcon size={16} />
      </button>
    </section>
  );
}
