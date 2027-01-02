import { PlusIcon, SlackLogoIcon, WhatsappLogoIcon } from "@phosphor-icons/react";
import { AgentIcon, KeyIcon, UsersThreeIcon } from "../../components/icons.tsx";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { MessageKey } from "@polen/shared/i18n";
import { EmptyState, ErrorState, LoadingNote, SkeletonText } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useMoney } from "../company/money.ts";
import { useCompanyMe } from "../company/queries.ts";
import { useAgentAccess, useAgents } from "./api.ts";
import {
  agentTabOf,
  agentTabParam,
  agentTabs,
  agentsLookedAfterBy,
  memberName,
  ownerOf,
  placesOf,
  type AgentTab,
  type AgentView,
  type WherePlace,
} from "./model.ts";
import { NewAgentDialog } from "./new-agent-dialog.tsx";
import { AgentTile, MemberAvatar } from "./parts.tsx";

const tabLabels: Record<AgentTab, MessageKey> = {
  all: "agents.tabs.all",
  mine: "agents.tabs.mine",
};

const shownPlaces = 3;

function PlaceChip({ place }: { place: WherePlace }) {
  const { t } = useI18n();
  return (
    <span className="ag-place-chip">
      {place.kind === "slack" ? (
        <>
          <SlackLogoIcon size={12} aria-hidden="true" />
          {place.label}
        </>
      ) : place.kind === "whatsapp" ? (
        <>
          <WhatsappLogoIcon size={12} aria-hidden="true" />
          {t("agents.where.whatsapp")}
        </>
      ) : (
        <>
          <KeyIcon size={12} aria-hidden="true" />
          {t("agents.where.api")}
        </>
      )}
    </span>
  );
}

function placeText(place: WherePlace, t: ReturnType<typeof useI18n>["t"]): string {
  if (place.kind === "slack") return place.label;
  return place.kind === "whatsapp" ? t("agents.where.whatsapp") : t("agents.where.api");
}

function WhereCell({ agent }: { agent: AgentView }) {
  const { t } = useI18n();
  const places = placesOf(agent);
  if (places.length === 0) return <span className="faint ag-hide-narrow">{t("agents.where.none")}</span>;
  return (
    <span className="ag-places ag-hide-narrow">
      {places.slice(0, shownPlaces).map((place) => (
        <PlaceChip key={place.id} place={place} />
      ))}
      {places.length > shownPlaces ? (
        <span className="ag-place-chip">{t("agents.where.more", { count: places.length - shownPlaces })}</span>
      ) : null}
    </span>
  );
}

function AgentRow({ agent }: { agent: AgentView }) {
  const { t } = useI18n();
  const money = useMoney();
  const owner = ownerOf(agent);
  const places = placesOf(agent);
  const line = t("agents.where.line", {
    where: places.length > 0 ? places.map((place) => placeText(place, t)).join(", ") : t("agents.where.none"),
    owner: owner ? memberName(owner) : t("agents.noOwner"),
  });
  return (
    <Link to={`/agents/${agent.slug}`} className="ag-row ag-list-grid" role="listitem">
      <span className="ag-who">
        <AgentTile agent={agent} />
        <span className="ag-who-text">
          <span className="ag-name">
            {agent.name}
            {agent.status === "paused" ? <span className="tag">{t("agents.status.paused")}</span> : null}
          </span>
          {agent.description ? <span className="ag-desc ag-hide-narrow">{agent.description}</span> : null}
          <span className="ag-desc ag-narrow-only">{line}</span>
        </span>
      </span>
      <WhereCell agent={agent} />
      <span className="ag-owner ag-hide-narrow">
        {owner ? (
          <>
            <MemberAvatar member={owner} small />
            <span className="co-ellipsis">{memberName(owner)}</span>
          </>
        ) : (
          <span className="faint">{t("agents.noOwner")}</span>
        )}
      </span>
      <span className="ag-spend">
        {t("agents.spentToday", { spent: money(agent.todaySpendMicros), cap: money(agent.dailyCapMicros) })}
      </span>
    </Link>
  );
}

function AgentTable({ agents }: { agents: AgentView[] }) {
  const { t } = useI18n();
  return (
    <div className="card ag-table">
      <div className="ag-row ag-head ag-list-grid" aria-hidden="true">
        <span>{t("agents.col.agent")}</span>
        <span className="ag-hide-narrow">{t("agents.col.where")}</span>
        <span className="ag-hide-narrow">{t("agents.col.owner")}</span>
        <span>{t("agents.col.today")}</span>
      </div>
      <div role="list" aria-label={t("agents.title")}>
        {agents.map((agent) => (
          <AgentRow key={agent.id} agent={agent} />
        ))}
      </div>
    </div>
  );
}

const skeletonRows = [
  { name: 120, desc: 210 },
  { name: 150, desc: 180 },
  { name: 96, desc: 200 },
];

function AgentTableSkeleton() {
  const { t } = useI18n();
  return (
    <div className="card ag-table">
      <LoadingNote />
      <div className="ag-row ag-head ag-list-grid" aria-hidden="true">
        <span>{t("agents.col.agent")}</span>
        <span className="ag-hide-narrow">{t("agents.col.where")}</span>
        <span className="ag-hide-narrow">{t("agents.col.owner")}</span>
        <span>{t("agents.col.today")}</span>
      </div>
      {skeletonRows.map((row, index) => (
        <div key={index} className="ag-row ag-list-grid" aria-hidden="true">
          <span className="ag-who">
            <span className="ag-tile skeleton-fill" />
            <span className="ag-who-text">
              <span className="ag-name">
                <SkeletonText width={row.name} />
              </span>
              <span className="ag-desc">
                <SkeletonText width={row.desc} />
              </span>
            </span>
          </span>
          <span className="ag-hide-narrow">
            <SkeletonText width={120} />
          </span>
          <span className="ag-owner ag-hide-narrow">
            <SkeletonText width={100} />
          </span>
          <span className="ag-spend">
            <SkeletonText width={110} />
          </span>
        </div>
      ))}
    </div>
  );
}

export function AgentsListSkeleton() {
  const { t } = useI18n();
  return (
    <main className="main">
      <div className="scroll">
        <div className="ag-list-page">
          <div className="ag-list-head">
            <div>
              <h1 className="h1">{t("agents.title")}</h1>
              <p className="sub2 ag-list-sub">{t("agents.subtitle")}</p>
            </div>
          </div>
          <div className="ag-tabs" aria-hidden="true">
            {[56, 84].map((width) => (
              <span key={width} className="ag-tab-skeleton">
                <SkeletonText width={width} />
              </span>
            ))}
          </div>
          <div className="ag-tab-panel">
            <AgentTableSkeleton />
          </div>
        </div>
      </div>
    </main>
  );
}

export function AgentsScreen() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const { admin } = useAgentAccess();
  const agents = useAgents();
  const all = agents.data ?? [];
  const email = useCompanyMe().data?.person.email ?? null;
  const mine = agentsLookedAfterBy(all, email);
  const asked = agentTabOf(params.get("tab"));
  const tab: AgentTab = admin ? asked : "mine";
  const tabs = admin ? agentTabs : agentTabs.filter((item) => item !== "all");
  const [creating, setCreating] = useState(false);
  const shownAgents = tab === "mine" ? mine : all;
  const counts: Record<AgentTab, number | null> = {
    all: agents.data ? all.length : null,
    mine: agents.data ? mine.length : null,
  };

  const choose = (next: AgentTab) => {
    const value = agentTabParam(next);
    setParams(value ? { tab: value } : {}, { replace: true });
  };

  let body;
  if (agents.isLoading) body = <AgentTableSkeleton />;
  else if (agents.error) body = <ErrorState error={agents.error} onRetry={() => void agents.refetch()} />;
  else if (tab === "mine" && mine.length === 0)
    body = (
      <EmptyState icon={<UsersThreeIcon size={26} />} title={t("agents.emptyMine")}>
        <p className="sub2">{t("agents.emptyMineHelp")}</p>
      </EmptyState>
    );
  else if (all.length === 0)
    body = (
      <EmptyState icon={<AgentIcon size={26} />} title={t("agents.empty")}>
        <p className="sub2">{t("agents.emptyHelp")}</p>
        {admin ? (
          <button className="btn p" onClick={() => setCreating(true)}>
            <PlusIcon size={15} />
            {t("agents.new")}
          </button>
        ) : null}
      </EmptyState>
    );
  else body = <AgentTable agents={shownAgents} />;

  return (
    <main className="main">
      <div className="scroll">
        <div className="ag-list-page">
          <div className="ag-list-head">
            <div>
              <h1 className="h1">{t("agents.title")}</h1>
              <p className="sub2 ag-list-sub">{t("agents.subtitle")}</p>
            </div>
            <span className="sp" />
            {admin ? (
              <button className="btn p" onClick={() => setCreating(true)}>
                <PlusIcon size={15} />
                {t("agents.new")}
              </button>
            ) : null}
          </div>
          <div className="ag-tabs" role="tablist" aria-label={t("agents.tabs.label")}>
            {tabs.map((item) => (
              <button
                key={item}
                role="tab"
                aria-selected={tab === item}
                className={tab === item ? "on" : ""}
                onClick={() => choose(item)}
              >
                {t(tabLabels[item])}
                {counts[item] !== null ? (
                  <small>{counts[item]}</small>
                ) : (
                  <small className="skeleton-hold" aria-hidden="true">
                    0
                  </small>
                )}
              </button>
            ))}
          </div>
          <div role="tabpanel" className="ag-tab-panel">
            {body}
          </div>
        </div>
      </div>
      {creating ? <NewAgentDialog onClose={() => setCreating(false)} /> : null}
    </main>
  );
}
