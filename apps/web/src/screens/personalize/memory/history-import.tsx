import { DownloadSimpleIcon } from "../../../components/icons.tsx";
import { Link } from "react-router";
import { ProviderLogo } from "../../../components/brand.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { exportUrl } from "../api.ts";
import "../bring/bring.css";

export function HistoryImport({ showExport = true }: { showExport?: boolean }) {
  const { t, locale } = useI18n();
  return (
    <section>
      <div className="settings-section">
        <h2 className="h2">{t("memory.historyTitle")}</h2>
      </div>
      <p className="help" style={{ marginTop: 0, marginBottom: 10 }}>
        {t("bring.entry")}
      </p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <Link className="btn" to="/import">
          <span className="history-entry-logos" aria-hidden="true">
            <span className="claude-tint">
              <ProviderLogo provider="claude_code" size={16} />
            </span>
            <ProviderLogo provider="openai" size={16} />
          </span>
          {t("bring.title")}
        </Link>
        {showExport ? (
          <a className="btn g" href={exportUrl(locale)} download>
            <DownloadSimpleIcon size={14} />
            {t("memory.downloadAll")}
          </a>
        ) : null}
      </div>
    </section>
  );
}
