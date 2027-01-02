import { CircleNotchIcon } from "@phosphor-icons/react";
import { WarningCircleIcon } from "../../components/icons.tsx";
import { useState, type FormEvent } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { useMoney } from "../company/money.ts";
import { useAgentPage } from "./agent-frame.tsx";
import { useUpdateAgent } from "./api.ts";
import { capDollarsText, capMicrosFrom, maxDailyCapDollars, spentShare, type AgentView } from "./model.ts";
import { PageHead } from "./parts.tsx";

function DailyCapForm({ agent }: { agent: AgentView }) {
  const { t } = useI18n();
  const update = useUpdateAgent(agent.id);
  const [text, setText] = useState(capDollarsText(agent.dailyCapMicros));
  const micros = capMicrosFrom(text);
  const dirty = micros !== null && micros !== agent.dailyCapMicros;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (micros === null || !dirty) return;
    update.mutate({ dailyCapMicros: micros });
  };
  return (
    <form className="card ag-cap" onSubmit={submit}>
      <label className="ag-grow">
        <span className="ag-rule-title">{t("agents.history.cap")}</span>
        <span className={`ag-rule-help${micros === null ? " ag-err" : ""}`}>
          {micros === null ? t("agents.history.capInvalid", { max: maxDailyCapDollars }) : t("agents.history.capHelp")}
        </span>
        <input
          className={`field ag-cap-input${micros === null ? " err" : ""}`}
          value={text}
          inputMode="decimal"
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <button type="submit" className="btn sm" disabled={!dirty || update.isPending}>
        {update.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
        {t("common.save")}
      </button>
      {update.isError ? (
        <span className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("prefs.saveFailed")}
        </span>
      ) : null}
    </form>
  );
}

export function AgentHistoryScreen() {
  const { t } = useI18n();
  const money = useMoney();
  const { agent, canManage } = useAgentPage();
  const share = spentShare(agent);
  return (
    <div className="ag-pane ag-pane-narrow">
      <PageHead title={t("agents.menu.history")} subtitle={t("agents.history.subtitle")} />
      <div className="card ag-spend-card">
        <div className="ag-rule-title">{t("agents.history.today")}</div>
        <div className="ag-big">
          {t("agents.history.spent", { spent: money(agent.todaySpendMicros), cap: money(agent.dailyCapMicros) })}
        </div>
        <div
          className="meter ag-meter"
          role="meter"
          aria-label={t("agents.history.today")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(share * 100)}
        >
          <span className={share >= 0.8 ? "warn" : ""} style={{ width: `${Math.round(share * 100)}%` }} />
        </div>
        <div className="faint co-small">{t("agents.history.resets")}</div>
      </div>
      {canManage ? <DailyCapForm key={agent.dailyCapMicros} agent={agent} /> : null}
    </div>
  );
}
