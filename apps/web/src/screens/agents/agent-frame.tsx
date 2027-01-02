import { ArrowLeftIcon } from "@phosphor-icons/react";
import { AgentIcon } from "../../components/icons.tsx";
import { changesAgent } from "@polen/shared";
import { Link, Outlet, useLocation, useOutletContext, useParams } from "react-router";
import { EmptyState, ErrorState, Loading, SkeletonText } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { PhoneAgentMissing, PhoneAgentPart, PhoneAgentsFailed, PhoneAgentsLoading } from "../../phone/agents/frame.tsx";
import { agentPartPath, agentPath, companyAgentsPath } from "../../phone/agents/parts.ts";
import { usePhoneScreens } from "../../phone/phone-screens.ts";
import { useAgentAccess, useAgents } from "./api.ts";
import type { AgentView } from "./model.ts";
import { LineSkeleton } from "./parts.tsx";

export type AgentPageContext = { agent: AgentView; canEdit: boolean; canManage: boolean };

export function useAgentPage(): AgentPageContext {
  return useOutletContext<AgentPageContext>();
}

export function BackTop({ to, label }: { to: string; label: string }) {
  return (
    <div className="top b ag-top">
      <Link to={to} className="btn sm g ag-back">
        <ArrowLeftIcon size={14} />
        {label}
      </Link>
    </div>
  );
}

const skeletonChips = [96, 150, 110];

export function AgentHeroSkeleton() {
  return (
    <header className="ag-hero" aria-hidden="true">
      <span className="ag-tile lg skeleton-fill" />
      <div className="ag-hero-main">
        <h1 className="ag-title">
          <SkeletonText width={180} />
        </h1>
        <p className="ag-hero-desc">
          <SkeletonText width={300} />
        </p>
        <div className="ag-chips">
          {skeletonChips.map((width, index) => (
            <span key={index} className="chip ag-chip">
              <SkeletonText width={width} />
            </span>
          ))}
        </div>
      </div>
    </header>
  );
}

function SkeletonSection({ rows, title }: { rows: number; title: number }) {
  return (
    <section className="ag-sec" aria-hidden="true">
      <div className="ag-sec-head">
        <h3 className="ag-sec-title">
          <SkeletonText width={title} />
        </h3>
      </div>
      <LineSkeleton rows={rows} />
    </section>
  );
}

export function AgentFrameSkeleton() {
  const { t } = useI18n();
  const { slug } = useParams();
  const location = useLocation();
  const onPage = location.pathname.replace(/\/+$/, "") === `/agents/${slug ?? ""}`;
  if (usePhoneScreens()) return <PhoneAgentsLoading parent={companyAgentsPath} />;
  return (
    <main className="main ag-main" aria-busy="true">
      <BackTop to="/agents/company" label={t("agents.back")} />
      <div className="ag-frame">
        <AgentHeroSkeleton />
        <section className="ag-page">
          {onPage ? (
            <div className="ag-one">
              <div className="ag-col">
                <SkeletonSection rows={3} title={64} />
                <SkeletonSection rows={2} title={56} />
                <SkeletonSection rows={3} title={96} />
              </div>
              <div className="ag-col">
                <SkeletonSection rows={4} title={130} />
                <SkeletonSection rows={2} title={110} />
                <SkeletonSection rows={3} title={80} />
              </div>
            </div>
          ) : (
            <Loading />
          )}
        </section>
      </div>
    </main>
  );
}

export function AgentRoute() {
  const { t } = useI18n();
  const { slug } = useParams();
  const agents = useAgents();
  const { admin: canManage } = useAgentAccess();
  const phone = usePhoneScreens();
  const agent = agents.data?.find((item) => item.slug === slug);

  if (agents.isLoading || (!agents.data && !agents.error)) return <AgentFrameSkeleton />;
  if (phone && agents.error)
    return <PhoneAgentsFailed parent={companyAgentsPath} error={agents.error} onRetry={() => agents.refetch()} />;
  if (phone && !agent) return <PhoneAgentMissing />;
  if (agents.error)
    return (
      <main className="main">
        <BackTop to="/agents/company" label={t("agents.back")} />
        <ErrorState error={agents.error} onRetry={() => void agents.refetch()} />
      </main>
    );
  if (!agent)
    return (
      <main className="main">
        <BackTop to="/agents/company" label={t("agents.back")} />
        <EmptyState icon={<AgentIcon size={26} />} title={t("agents.notFound")}>
          <p className="sub2">{t("agents.notFoundHelp")}</p>
          <Link to="/agents/company" className="btn">
            {t("agents.back")}
          </Link>
        </EmptyState>
      </main>
    );
  const canEdit = canManage || changesAgent(agent.myRole);
  return <Outlet context={{ agent, canEdit, canManage } satisfies AgentPageContext} />;
}

function detailParent(pathname: string, slug: string): string {
  if (pathname.endsWith("/connectors")) return agentPartPath(slug, "tools");
  if (pathname.endsWith("/people")) return agentPartPath(slug, "team");
  return agentPath(slug);
}

export function AgentDetailLayout() {
  const { t } = useI18n();
  const context = useAgentPage();
  const { pathname } = useLocation();
  const { slug } = context.agent;
  if (usePhoneScreens())
    return (
      <PhoneAgentPart parent={detailParent(pathname, slug)}>
        <Outlet context={context} />
      </PhoneAgentPart>
    );
  return (
    <main className="main ag-main">
      <BackTop to={`/agents/${context.agent.slug}`} label={t("agents.backToAgent", { name: context.agent.name })} />
      <div className="ag-frame">
        <section className="ag-page">
          <Outlet context={context} />
        </section>
      </div>
    </main>
  );
}
