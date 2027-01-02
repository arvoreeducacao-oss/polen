import { DownloadSimpleIcon } from "../../components/icons.tsx";
import { useQuery } from "@tanstack/react-query";
import type { DataSummary } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { HelpTip } from "../../components/help-tip.tsx";
import { ErrorState } from "../../components/states.tsx";
import { request } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { exportUrl } from "./api.ts";
import { ArchivedChats } from "./archived-chats.tsx";
import { HistoryImport } from "./memory/history-import.tsx";
import { SettingsPage } from "./settings-layout.tsx";
import { ControlSkeleton } from "../../components/row-skeletons.tsx";

const rows: { key: "chats" | "importedChats" | "memories" | "skills" | "connectors"; label: MessageKey }[] = [
  { key: "chats", label: "data.chats" },
  { key: "importedChats", label: "data.importedChats" },
  { key: "memories", label: "data.memories" },
  { key: "skills", label: "data.skills" },
  { key: "connectors", label: "data.connectors" },
];

export function DataScreen() {
  const { t, number, locale } = useI18n();
  const summary = useQuery({
    queryKey: ["data-summary"],
    queryFn: async () => (await request<{ summary: DataSummary }>("/api/data/summary")).summary,
  });

  return (
    <SettingsPage title={t("prefs.data")}>
      <div className="narrow">
        {summary.error ? (
          <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />
        ) : (
          <dl className="card set-list data-counts" aria-busy={summary.isLoading}>
            {rows.map((row) => (
              <div key={row.key} className="set-row">
                <dt className="set-text">{t(row.label)}</dt>
                <dd className="set-control num">
                  {summary.data ? number(summary.data[row.key]) : <ControlSkeleton shape="value" />}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <div className="settings-section help-head">
          <h2 className="h2">{t("data.exportTitle")}</h2>
          <HelpTip label={t("common.helpAbout", { topic: t("data.exportTitle") })}>
            <p>{t("data.exportHelp")}</p>
          </HelpTip>
        </div>
        <a className="btn" href={exportUrl(locale)} download>
          <DownloadSimpleIcon size={14} />
          {t("memory.downloadAll")}
        </a>
        <HistoryImport showExport={false} />
        <ArchivedChats />
      </div>
    </SettingsPage>
  );
}
