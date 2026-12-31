import { CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { formatUsd, modelDisplayName, type Connection, type ModelOption, type UsageReport } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { DayBars } from "../../screens/personalize/ai/day-bars.tsx";
import {
  compactCount,
  monthLabel,
  monthTotals,
  shiftMonth,
  type SpendingMeasure,
} from "../../screens/personalize/ai/spending.ts";
import { useUsageReport } from "../../screens/personalize/api.ts";
import { PageFailure } from "../page-parts.tsx";
import { sameModel } from "../composer/pick-model.ts";
import { Segments } from "../segments.tsx";
import { feel } from "../touch.ts";
import { SettingsPart } from "./settings-part.tsx";

function MonthReport({
  report,
  models,
  connections,
}: {
  report: UsageReport;
  models: ModelOption[];
  connections: Connection[];
}) {
  const { t, plural, number } = useI18n();
  const { cost, tokens } = monthTotals(report);
  const [chosen, setChosen] = useState<SpendingMeasure | null>(null);
  const measure = chosen ?? (cost > 0 ? "cost" : "tokens");
  if (tokens === 0) return <p className="ph-help">{t("usage.emptyMonth")}</p>;
  return (
    <>
      <div className="ph-spent">
        <p className="ph-item-line">{t("usage.spentOnKeys")}</p>
        <p className="ph-spent-total num">{formatUsd(cost)}</p>
        <p className="ph-item-line">{t("usage.tokensCount", { count: number(tokens) })}</p>
        <Segments
          label={t("usage.measure")}
          options={[
            { value: "cost", label: t("usage.measureCost") },
            { value: "tokens", label: t("usage.measureTokens") },
          ]}
          value={measure}
          onPick={setChosen}
        />
        <DayBars days={report.days} measure={measure} />
      </div>
      <ul className="ph-group ph-spent-models">
        {report.models.map((row) => {
          const model = models.find((one) => sameModel(one, row));
          const connection = connections.find(({ id }) => id === row.connectionId);
          return (
            <li key={`${row.connectionId}:${row.modelId}`} className="ph-item">
              <span className="ph-grow">
                <span className="ph-item-title ph-cut">
                  {model ? modelDisplayName(model.label, model.modelId) : row.modelId}
                </span>
                <span className="ph-item-line ph-two">
                  {[
                    connection?.label ?? t("usage.removedAi"),
                    plural("phoneScreens.settings.replies", row.replies),
                    t("usage.tokensCount", { count: compactCount(row.inputTokens + row.outputTokens, number) }),
                  ].join(" · ")}
                </span>
              </span>
              <span className="ph-item-value num">
                {row.costMicros === null ? t("usage.includedInPlan") : formatUsd(row.costMicros)}
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function SpendingPart({
  thisMonth,
  timeZone,
  models,
  connections,
}: {
  thisMonth: string;
  timeZone: string;
  models: ModelOption[];
  connections: Connection[];
}) {
  const { t, locale } = useI18n();
  const [month, setMonth] = useState(thisMonth);
  const report = useUsageReport(month, timeZone);
  const step = (delta: number) => {
    feel("tap");
    setMonth(shiftMonth(month, delta));
  };
  return (
    <SettingsPart title={t("usage.spendingTitle")}>
      <div className="ph-month">
        <button type="button" className="ph-hit" aria-label={t("usage.previousMonth")} onClick={() => step(-1)}>
          <CaretLeftIcon size={20} weight="bold" aria-hidden="true" />
        </button>
        <span className="ph-grow" aria-live="polite">
          {monthLabel(locale, month)}
        </span>
        <button
          type="button"
          className="ph-hit"
          aria-label={t("usage.nextMonth")}
          disabled={month >= thisMonth}
          onClick={() => step(1)}
        >
          <CaretRightIcon size={20} weight="bold" aria-hidden="true" />
        </button>
      </div>
      {report.isLoading ? (
        <div role="status">
          <span className="sr-only">{t("common.loading")}</span>
          <div className="ph-spent skeleton" aria-hidden="true" />
        </div>
      ) : !report.data ? (
        <PageFailure text={t("common.somethingWrong")} onRetry={() => void report.refetch()} />
      ) : (
        <MonthReport report={report.data} models={models} connections={connections} />
      )}
    </SettingsPart>
  );
}
