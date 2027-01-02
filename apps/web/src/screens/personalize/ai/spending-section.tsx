import { CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react";
import { ChartBarIcon } from "../../../components/icons.tsx";
import { useState } from "react";
import { formatUsd, type Connection, type ModelOption, type UsageReport } from "@polen/shared";
import { EmptyState, ErrorState } from "../../../components/states.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { DayBars } from "./day-bars.tsx";
import { compactCount, monthLabel, monthTotals, shiftMonth, type SpendingMeasure } from "./spending.ts";

function ModelTable({
  report,
  models,
  connections,
}: {
  report: UsageReport;
  models: ModelOption[];
  connections: Connection[];
}) {
  const { t, number } = useI18n();
  return (
    <div style={{ overflowX: "auto", overscrollBehaviorX: "none" }}>
      <table className="usage-table">
        <thead>
          <tr>
            <th>{t("usage.colModel")}</th>
            <th>{t("usage.colAi")}</th>
            <th className="n">{t("usage.colReplies")}</th>
            <th className="n">{t("usage.colTokens")}</th>
            <th className="n">{t("usage.colCost")}</th>
          </tr>
        </thead>
        <tbody>
          {report.models.map((row) => {
            const model = models.find((item) => item.connectionId === row.connectionId && item.modelId === row.modelId);
            const connection = connections.find((item) => item.id === row.connectionId);
            return (
              <tr key={`${row.connectionId}:${row.modelId}`}>
                <td>{model?.label ?? row.modelId}</td>
                <td className="muted">{connection?.label ?? t("usage.removedAi")}</td>
                <td className="n num">{number(row.replies)}</td>
                <td className="n num">{compactCount(row.inputTokens + row.outputTokens, number)}</td>
                <td className="n num">
                  {row.costMicros === null ? (
                    <span className="faint">{t("usage.includedInPlan")}</span>
                  ) : (
                    formatUsd(row.costMicros)
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function SpendingSection({
  month,
  onMonth,
  thisMonth,
  report,
  loading,
  error,
  onRetry,
  models,
  connections,
}: {
  month: string;
  onMonth: (month: string) => void;
  thisMonth: string;
  report: UsageReport | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  models: ModelOption[];
  connections: Connection[];
}) {
  const { t, locale, number } = useI18n();
  const { cost: totalCost, tokens: totalTokens } = monthTotals(report);
  const [chosenMeasure, setChosenMeasure] = useState<SpendingMeasure | null>(null);
  const measure: SpendingMeasure = chosenMeasure ?? (totalCost > 0 ? "cost" : "tokens");

  return (
    <section>
      <div className="row" style={{ margin: "26px 0 8px", gap: 8 }}>
        <h2 className="h2">{t("usage.spendingTitle")}</h2>
        <span className="sp" />
        <button className="ib" aria-label={t("usage.previousMonth")} onClick={() => onMonth(shiftMonth(month, -1))}>
          <CaretLeftIcon size={16} />
        </button>
        <span style={{ fontSize: 13, minWidth: 120, textAlign: "center" }} aria-live="polite">
          {monthLabel(locale, month)}
        </span>
        <button
          className="ib"
          aria-label={t("usage.nextMonth")}
          disabled={month >= thisMonth}
          onClick={() => onMonth(shiftMonth(month, 1))}
        >
          <CaretRightIcon size={16} />
        </button>
      </div>
      <div className="card" style={{ padding: "14px 16px" }}>
        {loading ? (
          <div className="skeleton" style={{ height: 150 }} />
        ) : error || !report ? (
          <ErrorState error={error} onRetry={onRetry} />
        ) : totalTokens === 0 ? (
          <EmptyState icon={<ChartBarIcon size={24} />} title={t("usage.emptyMonth")} />
        ) : (
          <>
            <div className="row" style={{ alignItems: "flex-end" }}>
              <div>
                <div className="faint" style={{ fontSize: 12 }}>
                  {t("usage.spentOnKeys")}
                </div>
                <div className="num" style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-0.01em" }}>
                  {formatUsd(totalCost)}
                </div>
                <div className="faint" style={{ fontSize: 12 }}>
                  {t("usage.tokensCount", { count: number(totalTokens) })}
                </div>
              </div>
              <span className="sp" />
              <div className="seg" role="radiogroup" aria-label={t("usage.measure")}>
                <button
                  role="radio"
                  aria-checked={measure === "cost"}
                  className={measure === "cost" ? "on" : ""}
                  onClick={() => setChosenMeasure("cost")}
                >
                  {t("usage.measureCost")}
                </button>
                <button
                  role="radio"
                  aria-checked={measure === "tokens"}
                  className={measure === "tokens" ? "on" : ""}
                  onClick={() => setChosenMeasure("tokens")}
                >
                  {t("usage.measureTokens")}
                </button>
              </div>
            </div>
            <div style={{ marginTop: 18 }}>
              <DayBars days={report.days} measure={measure} />
            </div>
            <div style={{ marginTop: 16 }}>
              <ModelTable report={report} models={models} connections={connections} />
            </div>
          </>
        )}
      </div>
    </section>
  );
}
