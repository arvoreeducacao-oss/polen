import { PlusIcon } from "@phosphor-icons/react";
import { PlugIcon } from "../../../components/icons.tsx";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { EmptyState, ErrorState } from "../../../components/states.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { useConnections, useModels } from "../../../lib/queries.ts";
import { browserTimeZone, currentMonth, useAiJobs, useUsageReport } from "../api.ts";
import { CompanyAiCard } from "../../company/member-overview.tsx";
import { SettingsPage } from "../settings-layout.tsx";
import { ConnectionList } from "./connection-list.tsx";
import { FallbackCard } from "./fallback-card.tsx";
import { JobsSection } from "./jobs-section.tsx";
import { LimitCard } from "./limit-card.tsx";
import { SpendingSection } from "./spending-section.tsx";
import { AiPageSkeleton } from "../settings-skeletons.tsx";

export function AiUsageScreen() {
  const { t } = useI18n();
  const timeZone = useMemo(() => browserTimeZone(), []);
  const thisMonth = useMemo(() => currentMonth(timeZone), [timeZone]);
  const [month, setMonth] = useState(thisMonth);
  const connections = useConnections();
  const models = useModels();
  const jobs = useAiJobs();
  const currentReport = useUsageReport(thisMonth, timeZone);
  const shownReport = useUsageReport(month, timeZone);

  const actions = (
    <Link className="btn sm" to="/connect">
      <PlusIcon size={14} />
      {t("usage.connectAnother")}
    </Link>
  );

  if (connections.isLoading || models.isLoading || jobs.isLoading)
    return (
      <SettingsPage title={t("settings.ai")} actions={actions}>
        <AiPageSkeleton />
      </SettingsPage>
    );

  const failed = connections.error ?? models.error ?? jobs.error;
  if (failed || !connections.data || !models.data || !jobs.data)
    return (
      <SettingsPage title={t("settings.ai")} actions={actions}>
        <ErrorState
          error={failed}
          onRetry={() => {
            void connections.refetch();
            void models.refetch();
            void jobs.refetch();
          }}
        />
      </SettingsPage>
    );

  if (connections.data.length === 0)
    return (
      <SettingsPage title={t("settings.ai")}>
        <div className="usage-company">
          <CompanyAiCard />
        </div>
        <EmptyState icon={<PlugIcon size={26} />} title={t("home.noAi")}>
          <Link className="btn p" to="/connect">
            {t("home.connect")}
          </Link>
        </EmptyState>
      </SettingsPage>
    );

  return (
    <SettingsPage title={t("settings.ai")} actions={actions}>
      <div className="usage-company">
        <CompanyAiCard />
      </div>
      <div className="usage-grid">
        <div style={{ gridArea: "list", minWidth: 0 }}>
          <ConnectionList connections={connections.data} report={currentReport.data} models={models.data.models} />
        </div>
        <div style={{ gridArea: "side", display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
          <FallbackCard connections={connections.data} />
          <LimitCard keys={currentReport.data?.keys} />
        </div>
        <div style={{ gridArea: "jobs", minWidth: 0 }}>
          <JobsSection jobs={jobs.data} models={models.data.models} connections={connections.data} />
        </div>
        <div style={{ gridArea: "spend", minWidth: 0 }}>
          <SpendingSection
            month={month}
            onMonth={setMonth}
            thisMonth={thisMonth}
            report={shownReport.data}
            loading={shownReport.isLoading}
            error={shownReport.error}
            onRetry={() => void shownReport.refetch()}
            models={models.data.models}
            connections={connections.data}
          />
        </div>
      </div>
    </SettingsPage>
  );
}
