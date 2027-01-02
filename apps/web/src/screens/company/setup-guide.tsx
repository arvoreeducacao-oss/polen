import { ArrowRightIcon, CheckIcon } from "@phosphor-icons/react";
import { WarningCircleIcon } from "../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "react-router";
import type { CompanyModelRule } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ProviderLogo } from "../../components/brand.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { companyApi, companyKeys } from "./api.ts";
import { costTier, ruleOwner, suggestedModels } from "./model-groups.ts";
import { formatPrice } from "./prices.ts";
import { useCompanyConnections, useCompanyMe, useModelRules, useSpendLimits } from "./queries.ts";
import { nextSetupStep, setupStepPath, setupSteps, type SetupStepId } from "./setup.ts";

const stepText: Record<SetupStepId, { title: MessageKey; help: MessageKey; action: MessageKey }> = {
  key: { title: "company.nav.connections", help: "company.setup.keyHelp", action: "company.connections.add" },
  models: { title: "company.nav.models", help: "company.setup.modelsHelp", action: "company.setup.modelsAction" },
  limit: { title: "company.setup.limitTitle", help: "company.setup.limitHelp", action: "company.setup.limitAction" },
};

const groupsPath = "/settings/company/people?view=groups";

export function SetupGuide() {
  const { t } = useI18n();
  const location = useLocation();
  const me = useCompanyMe();
  const connections = useCompanyConnections();
  const rules = useModelRules();
  const limits = useSpendLimits();
  if (!me.data || !connections.data || !rules.data || !limits.data) return null;
  const steps = setupSteps({
    connections: connections.data.connections,
    rules: rules.data.rows,
    limits: limits.data.limits,
  });
  const next = nextSetupStep(steps);
  if (next === null) return null;
  const company = me.data.company.name;
  const done = steps.filter((step) => step.done).length;
  const nextPath = setupStepPath[next];
  return (
    <section className="card co-setup" aria-labelledby="company-setup-title">
      <div className="co-setup-head">
        <h2 className="co-setup-title" id="company-setup-title">
          {t("company.setup.title", { company })}
        </h2>
        <span className="faint co-small">{t("company.setup.progress", { done, total: steps.length })}</span>
        <span className="co-grow" />
        {location.pathname === nextPath ? null : (
          <Link className="btn p sm" to={nextPath}>
            {t(stepText[next].action)}
            <ArrowRightIcon size={14} />
          </Link>
        )}
      </div>
      <ol className="co-setup-steps">
        {steps.map((step, index) => (
          <li
            key={step.id}
            className={`co-setup-step${step.done ? " done" : ""}${step.id === next ? " next" : ""}`}
            aria-current={step.id === next ? "step" : undefined}
          >
            <span className="co-setup-mark" aria-hidden="true">
              {step.done ? <CheckIcon size={13} weight="bold" /> : index + 1}
            </span>
            <span className="co-setup-text">
              <Link className="co-setup-name" to={setupStepPath[step.id]}>
                {t(stepText[step.id].title)}
                {step.done ? <span className="sr-only">{t("company.setup.doneLabel")}</span> : null}
              </Link>
              <span className="co-setup-help">{t(stepText[step.id].help, { company })}</span>
              {step.id === "limit" ? (
                <Link className="co-setup-link" to={groupsPath}>
                  {t("company.setup.buildGroups")}
                </Link>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      {next === "models" ? <SuggestedModels rules={rules.data.rows} /> : null}
    </section>
  );
}

function SuggestedModels({ rules }: { rules: CompanyModelRule[] }) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const suggestions = suggestedModels(rules);
  const allow = useMutation({
    mutationFn: async (keys: string[]) => {
      for (const key of keys) await companyApi.setModelRule(key, { audience: { everyone: true } });
    },
    onSettled: () => void client.invalidateQueries({ queryKey: companyKeys.models }),
  });
  if (suggestions.length === 0) return null;
  return (
    <section className="co-suggested" aria-labelledby="company-suggested-title">
      <div className="co-suggested-head">
        <h3 className="co-suggested-title" id="company-suggested-title">
          {t("company.setup.suggestedTitle")}
        </h3>
        <span className="faint co-small">{t("company.setup.suggestedHelp")}</span>
        <span className="co-grow" />
        {suggestions.length > 1 ? (
          <button
            type="button"
            className="btn sm"
            disabled={allow.isPending}
            onClick={() => allow.mutate(suggestions.map((rule) => rule.key))}
          >
            {t("company.setup.allowAll", { count: suggestions.length })}
          </button>
        ) : null}
      </div>
      <ul className="co-suggested-list">
        {suggestions.map((rule) => (
          <li key={rule.key} className="co-suggested-item">
            <SuggestedMark rule={rule} />
            <span className="co-suggested-text">
              <span className="co-suggested-name">{rule.label}</span>
              {rule.price ? (
                <span className="faint co-small">
                  {t("company.setup.suggestedPrice", {
                    input: formatPrice(rule.price.inputMicrosPerMillion, locale),
                    output: formatPrice(rule.price.outputMicrosPerMillion, locale),
                    cost: "$".repeat(costTier(rule.price) ?? 1),
                  })}
                </span>
              ) : null}
            </span>
            <button
              type="button"
              className="btn sm p"
              disabled={allow.isPending}
              aria-label={t("company.setup.allowFor", { model: rule.label })}
              onClick={() => allow.mutate([rule.key])}
            >
              {t("company.setup.allow")}
            </button>
          </li>
        ))}
      </ul>
      {allow.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("prefs.saveFailed")}
        </div>
      ) : null}
    </section>
  );
}

function SuggestedMark({ rule }: { rule: CompanyModelRule }) {
  const owner = ruleOwner(rule);
  if (owner === "anthropic" || owner === "openai" || owner === "google")
    return <ProviderLogo provider={owner} size={16} />;
  return null;
}
