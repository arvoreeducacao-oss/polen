import { ChartBarIcon, DownloadSimpleIcon } from "@phosphor-icons/react";
import { TemporaryIcon } from "../../components/icons.tsx";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { CompanyUsage } from "@polen/shared";
import { ProviderLogo } from "../../components/brand.tsx";
import { SelectMenu } from "../../components/select-menu.tsx";
import { EmptyState, ErrorState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { SettingsPage } from "../personalize/settings-layout.tsx";
import { CompanyPersonAvatar } from "../../components/company-person-avatar.tsx";
import { companyApi } from "./api.ts";
import { useMoney } from "./money.ts";
import { useCompanyMe, useUsage } from "./queries.ts";
import { barHeights, monthKey, recentMonths, sharePercent } from "./usage.ts";
import "./company.css";

function monthName(locale: string, month: string): string {
  const [year, index] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(
    new Date(year ?? 2000, (index ?? 1) - 1, 1),
  );
}

function Stat({
  label,
  value,
  help,
  warn,
  name,
}: {
  label: string;
  value: ReactNode;
  help: string;
  warn?: boolean;
  name?: boolean;
}) {
  return (
    <div className="card co-stat">
      <div className="faint co-small">{label}</div>
      <div className={`co-stat-value${warn ? " co-warn-text" : ""}${name ? " co-stat-name" : ""}`}>{value}</div>
      <div className="faint co-tiny">{help}</div>
    </div>
  );
}

function Share({
  spentMicros,
  limitMicros,
  none,
  warnAt,
}: {
  spentMicros: number;
  limitMicros: number | null;
  none: string;
  warnAt: number;
}) {
  const percent = sharePercent(spentMicros, limitMicros);
  if (percent === null) return <span className="faint co-small">{none}</span>;
  return (
    <span className={`meter${percent >= warnAt ? " w" : ""}`} role="img" aria-label={`${percent}%`}>
      <b style={{ width: `${percent}%` }} />
    </span>
  );
}

function UsageSkeleton() {
  const { t } = useI18n();
  return (
    <div className="co-page" role="status">
      <span className="sr-only">{t("common.loading")}</span>
      <div className="co-stats" aria-hidden="true">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="card co-stat">
            <span className="skeleton" style={{ width: "40%" }} />
            <span className="skeleton" style={{ width: "60%", height: 22, marginTop: 10 }} />
            <span className="skeleton" style={{ width: "70%", marginTop: 10 }} />
          </div>
        ))}
      </div>
      <div className="card co-chart" aria-hidden="true">
        <div className="co-bars">
          {[40, 60, 50, 70, 30, 65, 55, 75, 45, 80, 60, 70].map((height, index) => (
            <span key={index} className="skeleton" style={{ height: `${height}%` }} />
          ))}
        </div>
      </div>
    </div>
  );
}

function Report({ usage, month, warnAt }: { usage: CompanyUsage; month: string; warnAt: number }) {
  const { t, plural, number, locale } = useI18n();
  const money = useMoney();
  const heights = barHeights(usage.days);
  if (usage.spentMicros === 0 && usage.days.length === 0 && usage.incognito.chats === 0)
    return (
      <EmptyState icon={<ChartBarIcon size={24} />} title={t("company.usage.emptyTitle")}>
        <p className="sub2">{t("company.usage.emptyHelp")}</p>
      </EmptyState>
    );
  return (
    <>
      <div className="co-stats">
        <Stat
          label={t("company.usage.spent")}
          value={money(usage.spentMicros)}
          help={
            usage.limitsMicros !== null
              ? t("company.usage.ofLimits", { amount: money(usage.limitsMicros) })
              : t("company.usage.noLimits")
          }
        />
        <Stat
          label={t("company.usage.people")}
          value={number(usage.reach.using)}
          help={t("company.usage.ofPeople", { count: number(usage.reach.total) })}
        />
        <Stat
          label={t("company.usage.topModel")}
          name={usage.topModel !== null}
          value={
            usage.topModel ? (
              <span className="co-model">
                {usage.topModel.provider && usage.topModel.provider !== "custom" ? (
                  <ProviderLogo provider={usage.topModel.provider} size={16} />
                ) : null}
                <span className="co-ellipsis" title={usage.topModel.label}>
                  {usage.topModel.label}
                </span>
              </span>
            ) : (
              "–"
            )
          }
          help={usage.topModel ? t("company.usage.share", { percent: Math.round(usage.topModel.share * 100) }) : ""}
        />
        <Stat
          label={t("company.usage.nearLimit")}
          value={number(usage.nearLimit)}
          help={t("company.usage.aboveWarn", { percent: warnAt })}
          warn={usage.nearLimit > 0}
        />
      </div>
      {usage.days.length > 0 ? (
        <div className="card co-chart">
          <div className="co-chart-title">{t("company.usage.perDay")}</div>
          <div
            className="co-bars"
            role="img"
            aria-label={t("company.usage.chartLabel", { month: monthName(locale, month) })}
          >
            {usage.days.map((day, index) => (
              <span
                key={day.day}
                title={`${day.day} · ${money(day.spentMicros)}`}
                style={{ height: `${heights[index] ?? 0}%` }}
              />
            ))}
          </div>
        </div>
      ) : null}
      <div className="co-two-cols">
        <div className="card co-table" role="table">
          <div className="co-row co-head co-usage-grid" role="row">
            <span role="columnheader">{t("company.usage.byGroup")}</span>
            <span role="columnheader">{t("company.usage.ofItsLimit")}</span>
            <span role="columnheader" className="co-end">
              {t("company.usage.spent")}
            </span>
          </div>
          {usage.groups.map((group) => (
            <div key={group.id} className="co-row co-usage-grid" role="row">
              <span className="co-ellipsis" role="cell">
                {group.name}
              </span>
              <span role="cell">
                <Share
                  spentMicros={group.spentMicros}
                  limitMicros={group.limitMicros}
                  none={t("company.usage.noGroupLimit")}
                  warnAt={warnAt}
                />
              </span>
              <span className="num co-end" role="cell">
                {money(group.spentMicros)}
              </span>
            </div>
          ))}
        </div>
        <div className="card co-table" role="table">
          <div className="co-row co-head co-usage-grid" role="row">
            <span role="columnheader">{t("company.usage.byPerson")}</span>
            <span role="columnheader">{t("company.usage.ofTheirLimit")}</span>
            <span role="columnheader" className="co-end">
              {t("company.usage.spent")}
            </span>
          </div>
          {usage.people.map((person) => {
            const name = person.name ?? t("company.usage.unnamed");
            return (
              <div key={person.id} className="co-row co-usage-grid" role="row">
                <span className="co-who" role="cell">
                  <CompanyPersonAvatar orgId={person.id} name={name} className="av co-av" />
                  <span className="co-ellipsis">{name}</span>
                </span>
                <span role="cell">
                  <Share
                    spentMicros={person.spentMicros}
                    limitMicros={person.limitMicros}
                    none={t("company.usage.noLimit")}
                    warnAt={warnAt}
                  />
                </span>
                <span className="num co-end" role="cell">
                  {money(person.spentMicros)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <div className="card co-incognito">
        <TemporaryIcon size={18} className="muted" />
        <div className="co-grow">
          <div className="co-name">
            {plural("company.usage.incognito", usage.incognito.chats, {
              people: plural("company.usage.incognitoPeople", usage.incognito.people),
              amount: money(usage.incognito.spentMicros),
            })}
          </div>
          <div className="faint co-small">{t("company.usage.incognitoHelp")}</div>
        </div>
        <Link className="btn sm" to="/settings/company/audit?incognito=1">
          {t("company.usage.seeAudit")}
        </Link>
      </div>
    </>
  );
}

export function UsageScreen() {
  const { t, locale } = useI18n();
  const me = useCompanyMe();
  const months = recentMonths(new Date(), 6);
  const [month, setMonth] = useState(months[0] ?? monthKey(new Date()));
  const usage = useUsage(month);
  const warnAt = me.data?.limit.warnAtPercent ?? 80;
  return (
    <SettingsPage
      width="wide"
      title={t("company.usage.title")}
      actions={
        <>
          <SelectMenu
            className="field co-filter"
            label={t("company.usage.month")}
            value={month}
            groups={[{ options: months.map((item) => ({ value: item, label: monthName(locale, item) })) }]}
            onChange={setMonth}
          />
          <a className="btn sm" href={companyApi.usageCsvUrl(month)} download>
            <DownloadSimpleIcon size={14} />
            {t("company.usage.csv")}
          </a>
        </>
      }
    >
      {usage.isLoading ? (
        <UsageSkeleton />
      ) : usage.error || !usage.data ? (
        <ErrorState error={usage.error} onRetry={() => void usage.refetch()} />
      ) : (
        <div className="co-page">
          <Report usage={usage.data} month={month} warnAt={warnAt} />
        </div>
      )}
    </SettingsPage>
  );
}
