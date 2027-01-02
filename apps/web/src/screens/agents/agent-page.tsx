import { ArrowLeftIcon } from "@phosphor-icons/react";
import { EyeIcon, PauseCircleIcon, PencilSimpleIcon } from "../../components/icons.tsx";
import { Link, useNavigate } from "react-router";
import type { CompanyAgentStatus } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { SelectMenu } from "../../components/select-menu.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { PhoneAgentPage } from "../../phone/agents/agent-screen.tsx";
import { usePhoneScreens } from "../../phone/phone-screens.ts";
import { useMoney } from "../company/money.ts";
import { RowMenu } from "../company/ui.tsx";
import { useAgentPage } from "./agent-frame.tsx";
import { ApiSection } from "./api-section.tsx";
import { useUpdateAgent } from "./api.ts";
import { ComputerSection } from "./computer-section.tsx";
import { ConnectorsSection } from "./connectors-section.tsx";
import { DriveFolderSection } from "./drive-folder-section.tsx";
import { memberName, ownerOf, type AgentView } from "./model.ts";
import { AgentTile } from "./parts.tsx";
import { PeopleSection } from "./people-section.tsx";
import { PlacesSection } from "./places-section.tsx";
import { PromptSection } from "./prompt-section.tsx";
import { SkillsSection } from "./skills-section.tsx";

const statusLabels: Record<CompanyAgentStatus, MessageKey> = {
  active: "agents.status.active",
  paused: "agents.status.paused",
};

function StatusSelect({ agent, canEdit }: { agent: AgentView; canEdit: boolean }) {
  const { t } = useI18n();
  const update = useUpdateAgent(agent.id);
  return (
    <SelectMenu<CompanyAgentStatus>
      className="chip ag-chip"
      label={t("agents.statusFor", { name: agent.name })}
      value={agent.status}
      disabled={!canEdit || update.isPending}
      groups={[
        {
          options: (["active", "paused"] as const).map((status) => ({ value: status, label: t(statusLabels[status]) })),
        },
      ]}
      onChange={(status) => update.mutate({ status })}
      renderTrigger={() => (
        <>
          <span className={`ag-dot ${agent.status}`} aria-hidden="true" />
          {t(statusLabels[agent.status])}
        </>
      )}
    />
  );
}

function MoreMenu({ agent, canManage }: { agent: AgentView; canManage: boolean }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  return (
    <RowMenu
      label={t("agents.more", { name: agent.name })}
      actions={[
        { label: t("agents.more.history"), onSelect: () => navigate(`/agents/${agent.slug}/history`) },
        ...(canManage
          ? [{ label: t("agents.more.rules"), onSelect: () => navigate(`/agents/${agent.slug}/connectors`) }]
          : []),
      ]}
    />
  );
}

function AgentTop({ agent, canEdit, canManage }: { agent: AgentView; canEdit: boolean; canManage: boolean }) {
  const { t } = useI18n();
  return (
    <div className="top b ag-top">
      <Link to="/agents/company" className="btn sm g ag-back">
        <ArrowLeftIcon size={14} />
        {t("agents.back")}
      </Link>
      <span className="sp" />
      <StatusSelect agent={agent} canEdit={canEdit} />
      <MoreMenu agent={agent} canManage={canManage} />
    </div>
  );
}

function AgentHero({ agent, canEdit, canManage }: { agent: AgentView; canEdit: boolean; canManage: boolean }) {
  const { t } = useI18n();
  const money = useMoney();
  const owner = ownerOf(agent);
  return (
    <header className="ag-hero">
      <AgentTile agent={agent} size="lg" />
      <div className="ag-hero-main">
        <h1 className="ag-title">{agent.name}</h1>
        {agent.description ? <p className="ag-hero-desc">{agent.description}</p> : null}
        <div className="ag-chips">
          <Link to={`/agents/${agent.slug}/people`} className="chip ag-chip">
            <span className="muted">{t("agents.ownerChip")}</span>
            {owner ? memberName(owner) : t("agents.noOwner")}
          </Link>
          <Link to={`/agents/${agent.slug}/history`} className="chip ag-chip">
            {t("agents.capChip", { cap: money(agent.dailyCapMicros) })}
          </Link>
          <Link to={`/agents/${agent.slug}/history`} className="chip ag-chip">
            {t("agents.todayChip", { spent: money(agent.todaySpendMicros) })}
          </Link>
        </div>
        {canManage ? null : canEdit ? (
          <p className="help ag-read-only">
            <PencilSimpleIcon size={14} />
            {t("agents.editorNotice")}
          </p>
        ) : (
          <p className="help ag-read-only">
            <EyeIcon size={14} />
            {t("agents.readOnlyNotice")}
          </p>
        )}
        {agent.status === "paused" ? (
          <p className="help ag-paused">
            <PauseCircleIcon size={14} />
            {t("agents.pausedNotice")}
          </p>
        ) : null}
      </div>
    </header>
  );
}

export function AgentPage() {
  const { agent, canEdit, canManage } = useAgentPage();
  if (usePhoneScreens()) return <PhoneAgentPage agent={agent} canEdit={canEdit} canManage={canManage} />;
  return (
    <main className="main ag-main">
      <AgentTop agent={agent} canEdit={canEdit} canManage={canManage} />
      <div className="ag-frame">
        <AgentHero agent={agent} canEdit={canEdit} canManage={canManage} />
        <section className="ag-page">
          <div className="ag-one">
            <div className="ag-col">
              <PromptSection agent={agent} canEdit={canEdit} />
              <SkillsSection agent={agent} canEdit={canEdit} />
              <DriveFolderSection agent={agent} canEdit={canEdit} />
              <ConnectorsSection agent={agent} canManage={canManage} />
              <ComputerSection agent={agent} canEdit={canEdit} canManage={canManage} />
            </div>
            <div className="ag-col">
              <PlacesSection agent={agent} canEdit={canEdit} />
              <ApiSection agent={agent} canEdit={canEdit} />
              <PeopleSection agent={agent} canManage={canManage} />
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
