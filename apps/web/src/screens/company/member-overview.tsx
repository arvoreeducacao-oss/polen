import { BuildingsIcon, LockSimpleIcon, PlugsIcon } from "../../components/icons.tsx";
import { Link } from "react-router";
import { companyAllowsBrowser, type MyCompany } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ProviderLogo } from "../../components/brand.tsx";
import { HelpTip } from "../../components/help-tip.tsx";
import { SettingRow, SettingSection } from "../../components/setting-row.tsx";
import { EmptyState, ErrorState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { SettingsPage } from "../personalize/settings-layout.tsx";
import { formatCompanyDay } from "./format.ts";
import { useMoney } from "./money.ts";
import { useCompanyMe } from "./queries.ts";
import { sharePercent } from "./usage.ts";
import "./company.css";
import { SectionsSkeleton } from "../personalize/settings-skeletons.tsx";

function LimitRow({ company }: { company: MyCompany }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const { limit } = company;
  const percent = sharePercent(limit.spentMicros, limit.limitMicros);
  const resetsOn = formatCompanyDay(limit.resetsAt, locale, company.company.timeZone);
  return (
    <div className="co-row co-my-limit" role="row">
      <span className="co-grow" role="cell">
        <span className="co-policy-label">
          {t("company.member.limitTitle")}
          {limit.limitMicros === null ? null : (
            <HelpTip label={t("common.helpAbout", { topic: t("company.member.limitTitle") })}>
              <p>{t("company.member.limitHelp", { warn: limit.warnAtPercent, date: resetsOn })}</p>
            </HelpTip>
          )}
        </span>
        {limit.state === "blocked" ? (
          <span className="faint co-small co-block">{t("company.member.limitBlocked", { date: resetsOn })}</span>
        ) : limit.limitMicros === null ? (
          <span className="faint co-small co-block">
            {t("company.member.limitNone", { company: company.company.name })}
          </span>
        ) : null}
      </span>
      <span className="co-limit-value" role="cell">
        <span className={`num${limit.state === "ok" ? "" : " co-warn-text"}`}>
          {limit.limitMicros === null
            ? money(limit.spentMicros)
            : t("company.member.limitOf", { spent: money(limit.spentMicros), limit: money(limit.limitMicros) })}
        </span>
        {percent !== null ? (
          <span className={`meter${limit.state === "ok" ? "" : " w"}`} role="img" aria-label={`${percent}%`}>
            <b style={{ width: `${percent}%` }} />
          </span>
        ) : (
          <span className="faint co-tiny">{t("company.member.noLimit")}</span>
        )}
      </span>
    </div>
  );
}

export function CompanyAiCard() {
  const { t } = useI18n();
  const me = useCompanyMe();
  if (!me.data) return null;
  const company = me.data;
  return (
    <section className="co-company-ai" aria-labelledby="company-ai-title">
      <div className="co-section-head">
        <div className="help-head">
          <h2 className="h2" id="company-ai-title">
            {t("company.member.fromCompany", { company: company.company.name })}
          </h2>
          <HelpTip
            label={t("common.helpAbout", { topic: t("company.member.fromCompany", { company: company.company.name }) })}
          >
            <p>{t("company.member.keysHidden")}</p>
          </HelpTip>
        </div>
        <span className="tag">
          <LockSimpleIcon size={12} />
          {t("company.member.managed")}
        </span>
      </div>
      <div className="card co-table" role="table">
        {company.connections.length === 0 ? (
          <div className="co-row co-own-skills faint" role="row">
            <span role="cell">{t("company.member.noConnections", { company: company.company.name })}</span>
          </div>
        ) : (
          company.connections.map((connection) => (
            <div key={connection.id} className="co-row co-own-skills" role="row">
              <span className="co-who" role="cell">
                <span className="co-logo">
                  {connection.provider === "custom" ? (
                    <PlugsIcon size={15} />
                  ) : (
                    <ProviderLogo provider={connection.provider} size={16} />
                  )}
                </span>
                <span className="co-two">
                  {connection.label}
                  <span>{connection.models.map((model) => model.label).join(", ")}</span>
                </span>
              </span>
            </div>
          ))
        )}
        <LimitRow company={company} />
      </div>
    </section>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return <SettingRow label={label} control={<span className="muted co-small">{value}</span>} />;
}

const agentText: Record<MyCompany["policies"]["code"]["agents"][number], MessageKey> = {
  moss: "company.policies.agentPolen",
  claude_code: "company.policies.agentClaudeCode",
  codex: "company.policies.agentCodex",
};

function Rules({ company }: { company: MyCompany }) {
  const { t, plural } = useI18n();
  const { policies } = company;
  const yes = t("company.member.allowed");
  const no = t("company.member.notAllowed");
  const days = policies.privacy.chatRetentionDays;
  const retention =
    days === null
      ? t("company.policies.forever")
      : days % 365 === 0
        ? plural("company.policies.years", days / 365)
        : days % 30 === 0
          ? plural("company.policies.months", days / 30)
          : plural("company.policies.days", days);
  const where = [
    policies.code.where.computer ? t("company.policies.whereComputer") : null,
    policies.code.where.cloud ? t("company.policies.whereCloud") : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <>
      <SettingSection title={t("company.policies.bringTitle")}>
        <Fact label={t("company.policies.ownPlans")} value={policies.bring.ownPlans ? yes : no} />
        <Fact label={t("company.policies.ownApiKeys")} value={policies.bring.ownApiKeys ? yes : no} />
        <Fact label={t("company.policies.localModels")} value={policies.bring.localModels ? yes : no} />
      </SettingSection>
      <SettingSection title={t("company.policies.privacyTitle")}>
        <Fact label={t("company.policies.incognito")} value={policies.privacy.incognito ? yes : no} />
        <Fact label={t("company.policies.retention")} value={retention} />
        <Fact label={t("company.policies.exportAll")} value={policies.privacy.exportAll ? yes : no} />
      </SettingSection>
      <SettingSection title={t("company.policies.codeTitle")}>
        <Fact label={t("company.policies.where")} value={where} />
        <Fact
          label={t("company.policies.agents")}
          value={policies.code.agents.map((agent) => t(agentText[agent])).join(", ")}
        />
        <Fact label={t("company.policies.browser")} value={companyAllowsBrowser(policies) ? yes : no} />
        <Fact
          label={t("company.policies.askCommands")}
          value={policies.alwaysAsk.runCommands ? t("company.member.alwaysAsks") : t("company.member.youPick")}
        />
      </SettingSection>
      <SettingSection title={t("company.member.toolsTitle")}>
        <SettingRow
          label={plural("company.member.connectorsAllowed", company.connectors.allowed.length)}
          control={
            <Link className="btn sm" to="/settings/connectors">
              {t("company.member.openConnectors")}
            </Link>
          }
        />
        {company.skills.map((skill) => (
          <SettingRow
            key={skill.id}
            label={skill.name}
            control={
              <span className={`tag${skill.mode === "always" ? " plan" : ""}`}>
                {t(skill.mode === "always" ? "company.allowed.modeAlways" : "company.allowed.modeOptional")}
              </span>
            }
          />
        ))}
        <Fact label={t("company.allowed.ownSkills")} value={company.ownSkills ? yes : no} />
      </SettingSection>
    </>
  );
}

export function CompanyOverviewScreen() {
  const { t } = useI18n();
  const me = useCompanyMe();
  const name = me.data?.company.name ?? "";
  return (
    <SettingsPage
      title={t("company.member.title", { company: name })}
      help={
        me.data ? (
          <>
            <p>
              <strong>{t("company.member.youDecide")}</strong>
              {t("company.member.youDecideHelp")}
            </p>
            <p>
              <strong>{t("company.member.companyDecides", { company: name })}</strong>
              {t("company.member.companyDecidesHelp")}
            </p>
          </>
        ) : null
      }
    >
      <div className="co-page">
        {me.isLoading ? (
          <SectionsSkeleton sections={[3, 4]} />
        ) : me.error ? (
          <ErrorState error={me.error} onRetry={() => void me.refetch()} />
        ) : !me.data ? (
          <EmptyState icon={<BuildingsIcon size={24} />} title={t("company.member.noCompany")} />
        ) : (
          <>
            <CompanyAiCard />
            <Rules company={me.data} />
          </>
        )}
      </div>
    </SettingsPage>
  );
}
