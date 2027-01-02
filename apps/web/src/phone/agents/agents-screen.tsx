import { CaretRightIcon, PlusIcon, UsersThreeIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { useAgentAccess, useAgents } from "../../screens/agents/api.ts";
import {
  agentTabOf,
  agentTabParam,
  agentTabs,
  agentsLookedAfterBy,
  placesOf,
  type AgentTab,
  type AgentView,
} from "../../screens/agents/model.ts";
import { NewAgentDialog } from "../../screens/agents/new-agent-dialog.tsx";
import { AgentTile } from "../../screens/agents/parts.tsx";
import { useCompanyMe } from "../../screens/company/queries.ts";
import { CompanyAgentsIcon } from "../../components/icons.tsx";
import { PhoneRoom, RoomButton } from "../room.tsx";
import { Segments } from "../segments.tsx";
import { PhoneBlank } from "../states.tsx";
import { feel } from "../touch.ts";
import { PhoneAgentsFailed, PhoneAgentsLoading } from "./frame.tsx";
import { agentPath } from "./parts.ts";
import { useWhereText } from "./where-text.ts";

const tabLabels: Record<AgentTab, MessageKey> = { all: "agents.tabs.all", mine: "agents.tabs.mine" };

function AgentRow({ agent }: { agent: AgentView }) {
  const { t } = useI18n();
  const where = useWhereText();
  return (
    <li>
      <Link className="ph-item" to={agentPath(agent.slug)} draggable={false} onClick={() => feel("tap")}>
        <AgentTile agent={agent} />
        <span className="ph-grow">
          <span className="ph-item-title ph-cut">{agent.name}</span>
          <span className="ph-item-line ph-cut">{where(placesOf(agent))}</span>
        </span>
        <span className="ph-agent-state" data-state={agent.status}>
          {t(agent.status === "active" ? "agents.status.active" : "agents.status.paused")}
        </span>
        <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
      </Link>
    </li>
  );
}

export function PhoneAgentsScreen() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const { admin } = useAgentAccess();
  const agents = useAgents();
  const email = useCompanyMe().data?.person.email ?? null;
  const [creating, setCreating] = useState(false);
  if (agents.isLoading) return <PhoneAgentsLoading />;
  if (!agents.data) return <PhoneAgentsFailed error={agents.error} onRetry={() => agents.refetch()} />;
  const all = agents.data;
  const mine = agentsLookedAfterBy(all, email);
  const tab: AgentTab = admin ? agentTabOf(params.get("tab")) : "mine";
  const shown = tab === "mine" ? mine : all;
  const pick = (next: AgentTab) => {
    const value = agentTabParam(next);
    setParams(value ? { tab: value } : {}, { replace: true });
  };
  return (
    <PhoneRoom
      refreshes
      actions={
        admin ? (
          <RoomButton label={t("agents.new")} opens="dialog" onClick={() => setCreating(true)}>
            <PlusIcon size={22} weight="bold" aria-hidden="true" />
          </RoomButton>
        ) : undefined
      }
    >
      <h1 className="ph-room-name">{t("agents.title")}</h1>
      {admin && all.length > 0 ? (
        <Segments
          label={t("agents.tabs.label")}
          value={tab}
          onPick={pick}
          options={agentTabs.map((value) => ({
            value,
            label: t(tabLabels[value]),
            count: value === "mine" ? mine.length : all.length,
          }))}
        />
      ) : null}
      {all.length === 0 && admin ? (
        <PhoneBlank
          icon={<CompanyAgentsIcon size={30} weight="bold" />}
          title={t("agents.empty")}
          text={t("agents.emptyHelp")}
        >
          <button type="button" className="ph-bt go" onClick={() => setCreating(true)}>
            {t("agents.new")}
          </button>
        </PhoneBlank>
      ) : shown.length === 0 ? (
        <PhoneBlank
          icon={<UsersThreeIcon size={30} weight="bold" />}
          title={t("agents.emptyMine")}
          text={t("agents.emptyMineHelp")}
        />
      ) : (
        <ul className="ph-agent-list" aria-label={t("agents.title")}>
          {shown.map((agent) => (
            <AgentRow key={agent.id} agent={agent} />
          ))}
        </ul>
      )}
      {creating ? <NewAgentDialog onClose={() => setCreating(false)} /> : null}
    </PhoneRoom>
  );
}
