import { CaretRightIcon, PlusIcon } from "@phosphor-icons/react";
import { PlugIcon } from "../../components/icons.tsx";
import { useState } from "react";
import { Link } from "react-router";
import type { ManagedCompanyConnector } from "@polen/shared";
import { ErrorState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { ConnectorLogo } from "../personalize/connectors/connector-logo.tsx";
import { useAgentConnectors } from "./api.ts";
import { ConnectApiDialog } from "./connect-api-dialog.tsx";
import { AddConnectorDialog, hostOf, identityLabels } from "./connectors-screen.tsx";
import { connectorTally, connectorsOf, connectorsToAdd, isHttpApi, type AgentView } from "./model.ts";
import { LineSkeleton, SectionHead } from "./parts.tsx";

function ConnectorLine({ agent, connector }: { agent: AgentView; connector: ManagedCompanyConnector }) {
  const { t } = useI18n();
  const tally = connectorTally(connector, agent.policy);
  const host = hostOf(connector.url);
  const parts = isHttpApi(connector)
    ? [t("agents.connectors.outsideApi"), host, connector.hasSecret ? t("agents.connectors.keyStored") : null]
    : [t(identityLabels[connector.identity]), host];
  return (
    <Link
      to={`/agents/${agent.slug}/connectors`}
      className="ag-line ag-line-link"
      aria-label={t("agents.connectors.open", { name: connector.name })}
    >
      <span className="ag-line-icon" aria-hidden="true">
        {isHttpApi(connector) ? (
          <PlugIcon size={16} />
        ) : (
          <ConnectorLogo name={connector.name} catalogId={connector.catalogId} url={connector.url} size={16} />
        )}
      </span>
      <span className="ag-line-text">
        <span className="ag-line-title">{connector.name}</span>
        <span className="ag-line-sub">{parts.filter(Boolean).join(" · ")}</span>
      </span>
      <span className="ag-tally">
        {tally.allowed > 0 ? (
          <span className="a">{t("agents.connectors.tallyAllowed", { count: tally.allowed })}</span>
        ) : null}
        {tally.never > 0 ? (
          <span className="n">{t("agents.connectors.tallyNever", { count: tally.never })}</span>
        ) : null}
      </span>
      <CaretRightIcon size={14} className="faint" aria-hidden="true" />
    </Link>
  );
}

export function ConnectorsSection({ agent, canManage }: { agent: AgentView; canManage: boolean }) {
  const { t } = useI18n();
  const managed = useAgentConnectors(canManage);
  const [adding, setAdding] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const linked = managed.data ? connectorsOf(agent, managed.data) : [];
  const available = managed.data ? connectorsToAdd(agent, managed.data) : [];

  let body;
  if (!canManage) body = <p className="faint co-small ag-pad">{t("agents.connectors.adminOnly")}</p>;
  else if (managed.isLoading) body = null;
  else if (managed.error) body = <ErrorState error={managed.error} onRetry={() => void managed.refetch()} />;
  else if (linked.length === 0)
    body = (
      <div className="ag-pad">
        <div className="ag-line-title">{t("agents.connectors.empty")}</div>
        <p className="faint co-small ag-empty-help">{t("agents.connectors.emptyHelp")}</p>
      </div>
    );
  else body = linked.map((connector) => <ConnectorLine key={connector.id} agent={agent} connector={connector} />);

  return (
    <section className="ag-sec" data-section="connectors" aria-labelledby="ag-sec-connectors">
      <SectionHead
        id="ag-sec-connectors"
        title={t("agents.section.connectors")}
        actions={
          canManage ? (
            <button className="btn sm" disabled={!managed.data} onClick={() => setAdding(true)}>
              <PlusIcon size={14} />
              {t("agents.connectors.add")}
            </button>
          ) : null
        }
      />
      {canManage && managed.isLoading ? (
        <LineSkeleton rows={3} />
      ) : (
        <div className="card ag-lines">
          {body}
          {canManage && !managed.isLoading && !managed.error ? (
            <button className="ag-addrow" onClick={() => setConnecting(true)}>
              <PlusIcon size={15} />
              {t("agents.api.connect")}
            </button>
          ) : null}
        </div>
      )}
      {adding ? <AddConnectorDialog agent={agent} available={available} onClose={() => setAdding(false)} /> : null}
      {connecting ? <ConnectApiDialog agent={agent} onClose={() => setConnecting(false)} /> : null}
    </section>
  );
}
