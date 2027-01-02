import { PlusIcon } from "@phosphor-icons/react";
import { PlugIcon } from "../../components/icons.tsx";
import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router";
import { formatUsd, type Connection, type UsageReport } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useConnections, useModels } from "../../lib/queries.ts";
import { CompanyAiCard } from "../../screens/company/member-overview.tsx";
import { browserTimeZone, currentMonth, useAiJobs, useUsageReport } from "../../screens/personalize/api.ts";
import { PhoneRoom } from "../room.tsx";
import { useKeptScroll } from "../scroller.ts";
import { Sheet } from "../sheet.tsx";
import { PhoneBlank, PhoneListError, PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { ConnectionCard, ConnectionSheet } from "./ai-connection.tsx";
import { JobsPart } from "./ai-jobs.tsx";
import { ReservePart } from "./ai-reserve.tsx";
import { SpendingPart } from "./ai-spending.tsx";
import { LimitForm } from "./limit-form.tsx";
import { SettingsPart } from "./settings-part.tsx";
import { UseCard } from "./use-card.tsx";
import "./settings.css";

function CompanyPart() {
  return (
    <div className="ph-settings">
      <CompanyAiCard />
    </div>
  );
}

function KeysPart({ keys: { spentMicros, limitMicros, state } }: { keys: UsageReport["keys"] }) {
  const { t } = useI18n();
  const [setting, setSetting] = useState(false);
  const stop = useCallback(() => setSetting(false), []);
  const title = t("usage.keysLimitTitle");
  const help = t("usage.keysLimitHelp");
  const percent =
    limitMicros === null
      ? null
      : limitMicros === 0
        ? 100
        : Math.min(100, Math.round((spentMicros / limitMicros) * 100));
  return (
    <SettingsPart title={title} help={help}>
      <UseCard
        name={limitMicros === null ? t("usage.noLimit") : `${formatUsd(limitMicros)} ${t("usage.perMonth")}`}
        percent={percent}
        line={
          limitMicros === null
            ? t("usage.allKeysTogether")
            : t("usage.keysSpentOf", { spent: formatUsd(spentMicros), limit: formatUsd(limitMicros) })
        }
        onOpen={() => setSetting(true)}
      />
      {state === "warning" || state === "blocked" ? (
        <p className={state === "blocked" ? "ph-help ph-failed" : "ph-help"} role="status">
          {t(state === "blocked" ? "usage.keysBlocked" : "usage.keysWarning")}
        </p>
      ) : null}
      {setting ? (
        <Sheet title={title} sub={help} onClose={stop}>
          {(close) => (
            <LimitForm
              label={title}
              initialMicros={limitMicros}
              body={(monthlyMicros) => ({ monthlyMicros })}
              onDone={close}
            />
          )}
        </Sheet>
      ) : null}
    </SettingsPart>
  );
}

export function PhoneAiScreen() {
  const { t } = useI18n();
  const timeZone = useMemo(() => browserTimeZone(), []);
  const thisMonth = useMemo(() => currentMonth(timeZone), [timeZone]);
  const connections = useConnections();
  const models = useModels();
  const jobs = useAiJobs();
  const report = useUsageReport(thisMonth, timeZone);
  const [opened, setOpened] = useState<Connection | null>(null);
  const close = useCallback(() => setOpened(null), []);
  const ready = Boolean(connections.data && models.data && jobs.data);
  useKeptScroll("settings:ai", ready);
  return (
    <PhoneRoom
      parent="/settings"
      actions={
        <Link
          className="ph-round-glass ph-glass"
          to="/connect"
          aria-label={t("usage.connectAnother")}
          draggable={false}
          onClick={() => feel("tap")}
        >
          <PlusIcon size={22} weight="bold" aria-hidden="true" />
        </Link>
      }
    >
      <h1 className="ph-room-name">{t("settings.ai")}</h1>
      {connections.isLoading || models.isLoading || jobs.isLoading ? (
        <PhoneListSkeleton label={t("common.loading")} card />
      ) : !connections.data || !models.data || !jobs.data ? (
        <PhoneListError
          error={connections.error ?? models.error ?? jobs.error}
          title={t("phoneScreens.settings.aiFailed")}
          text={t("phoneScreens.agents.failedHelp")}
          onRetry={async () => {
            const results = await Promise.all([connections.refetch(), models.refetch(), jobs.refetch()]);
            return { isError: results.some(({ isError }) => isError) };
          }}
        />
      ) : connections.data.length === 0 ? (
        <>
          <CompanyPart />
          <PhoneBlank icon={<PlugIcon size={30} weight="bold" />} title={t("home.noAi")}>
            <Link className="ph-bt go" to="/connect" onClick={() => feel("tap")}>
              {t("home.connect")}
            </Link>
          </PhoneBlank>
        </>
      ) : (
        <>
          <div className="ph-uses">
            {connections.data.map((connection) => (
              <ConnectionCard
                key={connection.id}
                connection={connection}
                report={report.data}
                modelCount={models.data.models.filter(({ connectionId }) => connectionId === connection.id).length}
                onOpen={() => setOpened(connection)}
              />
            ))}
          </div>
          <CompanyPart />
          <ReservePart connections={connections.data} />
          <JobsPart jobs={jobs.data} models={models.data.models} />
          {report.data ? <KeysPart keys={report.data.keys} /> : null}
          <SpendingPart
            thisMonth={thisMonth}
            timeZone={timeZone}
            models={models.data.models}
            connections={connections.data}
          />
        </>
      )}
      {opened ? <ConnectionSheet connection={opened} report={report.data} onClose={close} /> : null}
    </PhoneRoom>
  );
}
