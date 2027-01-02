import { CircleNotchIcon, PlusIcon } from "@phosphor-icons/react";
import { PlugsIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import type {
  CompanyAgentReads,
  CompanyAgentWrites,
  CompanyConnectorIdentity,
  ManagedCompanyConnector,
  ManagedConnectorTool,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { HelpTip } from "../../components/help-tip.tsx";
import { EmptyState, ErrorState, Loading } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { companyApi, companyKeys } from "../company/api.ts";
import { toolStanding } from "../company/managed-connectors-section.tsx";
import { Dialog, RowMenu } from "../company/ui.tsx";
import { ConnectorLogo } from "../personalize/connectors/connector-logo.tsx";
import { useAgentPage } from "./agent-frame.tsx";
import { useAgentConnectors, useLinkAgentConnector, useUpdateAgent } from "./api.ts";
import {
  agentToolWrites,
  canChooseToolWrites,
  companyRuleFor,
  connectorsOf,
  connectorsToAdd,
  toolTally,
  type AgentView,
} from "./model.ts";
import { PageHead } from "./parts.tsx";

const writesChoices: readonly CompanyAgentWrites[] = ["allowed", "never"];
const readsChoices: readonly CompanyAgentReads[] = ["allowed", "never"];

const writesLabels: Record<CompanyAgentWrites, MessageKey> = {
  allowed: "agents.connectors.writes.allowed",
  never: "agents.connectors.writes.never",
};

export const identityLabels: Record<CompanyConnectorIdentity, MessageKey> = {
  polen: "company.managed.identity.polen",
  person: "company.managed.identity.person",
  shared: "company.managed.identity.shared",
};

export function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

function WritesSeg<T extends CompanyAgentWrites>({
  label,
  choices,
  value,
  canChoose,
  blockedTitle,
  busy,
  onChoose,
}: {
  label: string;
  choices: readonly T[];
  value: T;
  canChoose: (writes: T) => boolean;
  blockedTitle: (writes: T) => string | undefined;
  busy: boolean;
  onChoose: (writes: T) => void;
}) {
  const { t } = useI18n();
  return (
    <span className="seg ag-writes" role="radiogroup" aria-label={label}>
      {choices.map((writes) => {
        const open = canChoose(writes);
        return (
          <button
            key={writes}
            type="button"
            role="radio"
            aria-checked={value === writes}
            className={value === writes ? `on ${writes}` : ""}
            disabled={!open || busy}
            title={open ? undefined : blockedTitle(writes)}
            onClick={() => onChoose(writes)}
          >
            {t(writesLabels[writes])}
          </button>
        );
      })}
    </span>
  );
}

function SaveFailed() {
  const { t } = useI18n();
  return (
    <span className="help err" role="alert">
      <WarningCircleIcon size={13} />
      {t("prefs.saveFailed")}
    </span>
  );
}

function AgentRules({ agent, canManage }: { agent: AgentView; canManage: boolean }) {
  const { t } = useI18n();
  const update = useUpdateAgent(agent.id);
  const pending = update.isPending ? update.variables?.policy : undefined;
  return (
    <section className="card ag-group" aria-label={t("agents.connectors.rules")}>
      <div className="ag-group-head">
        <span className="co-two ag-grow">
          {t("agents.connectors.rules")}
          <span>{t("agents.connectors.rulesHelp")}</span>
        </span>
      </div>
      <div className="ag-tool">
        <span className="co-two ag-tool-name">
          {t("agents.connectors.reads")}
          <span>{t("agents.connectors.readsHelp")}</span>
        </span>
        <WritesSeg<CompanyAgentReads>
          label={t("agents.connectors.readsFor", { name: agent.name })}
          choices={readsChoices}
          value={pending?.reads ?? agent.policy.reads}
          canChoose={() => canManage}
          blockedTitle={() => undefined}
          busy={update.isPending}
          onChoose={(reads) => update.mutate({ policy: { reads } })}
        />
      </div>
      <div className="ag-tool">
        <span className="co-two ag-tool-name">
          {t("agents.connectors.changes")}
          <span>{t("agents.connectors.changesHelp")}</span>
        </span>
        <WritesSeg<CompanyAgentWrites>
          label={t("agents.connectors.changesFor", { name: agent.name })}
          choices={writesChoices}
          value={pending?.writes ?? agent.policy.writes}
          canChoose={() => canManage}
          blockedTitle={() => undefined}
          busy={update.isPending}
          onChoose={(writes) => update.mutate({ policy: { writes } })}
        />
      </div>
      {update.isError ? (
        <p className="ag-group-note">
          <SaveFailed />
        </p>
      ) : null}
    </section>
  );
}

function ToolWritesChoice({
  agent,
  connector,
  tool,
}: {
  agent: AgentView;
  connector: ManagedCompanyConnector;
  tool: ManagedConnectorTool;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const rule = useMutation({
    mutationFn: (writes: CompanyAgentWrites) =>
      companyApi.setManagedToolRule(connector.id, tool.name, companyRuleFor(connector, tool, writes)),
    onSuccess: (next) =>
      client.setQueryData<ManagedCompanyConnector[]>(companyKeys.managedConnectors, (current) =>
        current?.map((item) => (item.id === next.id ? next : item)),
      ),
  });
  const value = rule.isPending && rule.variables ? rule.variables : agentToolWrites(connector, tool, agent.policy);
  return (
    <span className="ag-writes-wrap">
      <WritesSeg<CompanyAgentWrites>
        label={t("agents.connectors.toolFor", { name: agent.name, tool: tool.title ?? tool.name })}
        choices={writesChoices}
        value={value}
        canChoose={(writes) => canChooseToolWrites(connector, tool, agent.policy, writes)}
        blockedTitle={() => t("agents.connectors.capped")}
        busy={rule.isPending}
        onChoose={(writes) => rule.mutate(writes)}
      />
      {rule.isError ? <SaveFailed /> : null}
    </span>
  );
}

function ToolRow({
  agent,
  connector,
  tool,
}: {
  agent: AgentView;
  connector: ManagedCompanyConnector;
  tool: ManagedConnectorTool;
}) {
  const { t } = useI18n();
  const pending = toolStanding(connector, tool) === "pending";
  return (
    <div className="ag-tool">
      <span className="co-two ag-tool-name">
        {tool.title ?? tool.name}
        <span className="mono">{tool.name}</span>
      </span>
      {pending ? (
        <span className="tag warn" title={t("agents.connectors.pendingHelp")}>
          {t("agents.connectors.pending")}
        </span>
      ) : (
        <ToolWritesChoice agent={agent} connector={connector} tool={tool} />
      )}
    </div>
  );
}

function ConnectorGroup({ agent, connector }: { agent: AgentView; connector: ManagedCompanyConnector }) {
  const { t } = useI18n();
  const link = useLinkAgentConnector(agent.id);
  const host = hostOf(connector.url);
  return (
    <section className="card ag-group" aria-label={connector.name}>
      <div className="ag-group-head">
        <span className="ag-logo">
          <ConnectorLogo name={connector.name} catalogId={connector.catalogId} url={connector.url} size={15} />
        </span>
        <span className="co-two ag-grow">
          {connector.name}
          {host ? <span>{host}</span> : null}
        </span>
        <span className="tag">{t(identityLabels[connector.identity])}</span>
        <RowMenu
          label={t("agents.connectors.menu", { name: connector.name })}
          busy={link.isPending}
          actions={[
            {
              label: t("agents.connectors.remove"),
              confirm: t("agents.connectors.removeConfirm"),
              danger: true,
              onSelect: () => link.mutate({ connector, linked: false }),
            },
          ]}
        />
      </div>
      {link.isError ? (
        <p className="help err ag-group-note" role="alert">
          <WarningCircleIcon size={14} />
          {t("prefs.saveFailed")}
        </p>
      ) : null}
      {connector.tools === null ? (
        <p className="faint co-small ag-group-note">{t("company.managed.notListed")}</p>
      ) : connector.tools.length === 0 ? (
        <p className="faint co-small ag-group-note">{t("company.managed.noTools")}</p>
      ) : (
        connector.tools.map((tool) => <ToolRow key={tool.name} agent={agent} connector={connector} tool={tool} />)
      )}
    </section>
  );
}

export function AddConnectorDialog({
  agent,
  available,
  onClose,
}: {
  agent: AgentView;
  available: ManagedCompanyConnector[];
  onClose: () => void;
}) {
  const { t, plural } = useI18n();
  const titleId = useId();
  const link = useLinkAgentConnector(agent.id);
  const [picked, setPicked] = useState<string | null>(available[0]?.id ?? null);
  const chosen = available.find((connector) => connector.id === picked) ?? null;
  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 className="h2" id={titleId}>
        {t("agents.connectors.addTitle", { name: agent.name })}
      </h2>
      <p className="sub2 co-dialog-sub">{t("agents.connectors.addHelp")}</p>
      {available.length === 0 ? (
        <p className="faint co-small">{t("agents.connectors.addEmpty")}</p>
      ) : (
        <div className="ag-pick-list" role="radiogroup" aria-labelledby={titleId}>
          {available.map((connector) => (
            <label key={connector.id} className={`ag-pick${picked === connector.id ? " on" : ""}`}>
              <input
                type="radio"
                name="agent-connector"
                checked={picked === connector.id}
                onChange={() => setPicked(connector.id)}
              />
              <span className="ag-logo">
                <ConnectorLogo name={connector.name} catalogId={connector.catalogId} url={connector.url} size={15} />
              </span>
              <span className="co-two ag-grow">
                {connector.name}
                <span>
                  {t(identityLabels[connector.identity])}
                  {connector.tools ? ` · ${plural("company.managed.toolCount", connector.tools.length)}` : ""}
                </span>
              </span>
            </label>
          ))}
        </div>
      )}
      {link.isError ? (
        <p className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("prefs.saveFailed")}
        </p>
      ) : null}
      <div className="dialog-actions">
        <span className="sp" />
        <button className="btn" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button
          className="btn p"
          disabled={!chosen || link.isPending}
          onClick={() => chosen && link.mutate({ connector: chosen, linked: true }, { onSuccess: onClose })}
        >
          {link.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
          {t("agents.connectors.addConfirm")}
        </button>
      </div>
    </Dialog>
  );
}

function Summary({ agent, connectors }: { agent: AgentView; connectors: ManagedCompanyConnector[] }) {
  const { t, plural } = useI18n();
  const tally = toolTally(connectors, agent.policy);
  return (
    <div className="card ag-summary">
      <span className="ag-big">{tally.on}</span>
      <span className="muted">
        {t("agents.connectors.toolsOn", { total: tally.total })} ·{" "}
        {plural("agents.connectors.count", connectors.length)}
      </span>
      <span className="ag-legend">
        <span>
          <b className="allowed" aria-hidden="true" />
          {t("agents.connectors.legendAllowed", { count: tally.allowed })}
        </span>
        <span>
          <b className="never" aria-hidden="true" />
          {t("agents.connectors.legendNever", { count: tally.never })}
        </span>
        <HelpTip label={t("common.helpAbout", { topic: t("agents.menu.connectors") })}>
          <p>{t("agents.connectors.sameRule")}</p>
        </HelpTip>
      </span>
    </div>
  );
}

export function AgentConnectorsScreen() {
  const { t } = useI18n();
  const { agent, canManage } = useAgentPage();
  const managed = useAgentConnectors(canManage);
  const [adding, setAdding] = useState(false);
  const linked = managed.data ? connectorsOf(agent, managed.data) : [];
  const available = managed.data ? connectorsToAdd(agent, managed.data) : [];

  const addButton = (
    <button className="btn sm" disabled={!managed.data} onClick={() => setAdding(true)}>
      <PlusIcon size={14} />
      {t("agents.connectors.add")}
    </button>
  );

  let body;
  if (!canManage) body = <p className="faint co-small ag-section-note">{t("agents.connectors.adminOnly")}</p>;
  else if (managed.isLoading) body = <Loading />;
  else if (managed.error) body = <ErrorState error={managed.error} onRetry={() => void managed.refetch()} />;
  else if (linked.length === 0)
    body = (
      <EmptyState icon={<PlugsIcon size={26} />} title={t("agents.connectors.empty")}>
        <p className="sub2">{t("agents.connectors.emptyHelp")}</p>
        <button className="btn p" onClick={() => setAdding(true)}>
          <PlusIcon size={15} />
          {t("agents.connectors.add")}
        </button>
      </EmptyState>
    );
  else
    body = (
      <>
        <Summary agent={agent} connectors={linked} />
        {linked.map((connector) => (
          <ConnectorGroup key={connector.id} agent={agent} connector={connector} />
        ))}
      </>
    );

  return (
    <div className="ag-pane ag-pane-narrow">
      <PageHead
        title={t("agents.menu.connectors")}
        subtitle={t("agents.connectors.subtitle")}
        actions={canManage ? addButton : undefined}
      />
      <AgentRules agent={agent} canManage={canManage} />
      {body}
      {adding ? <AddConnectorDialog agent={agent} available={available} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}
