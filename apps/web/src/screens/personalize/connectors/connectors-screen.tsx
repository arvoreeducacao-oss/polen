import {
  CircleNotchIcon,
  LinkSimpleIcon,
  PlugsIcon,
  PlusIcon,
  TerminalIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { SearchIcon } from "../../../components/icons.tsx";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import type { CatalogConnector, CompanyCalledConnector, Connector } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { EmptyState, ErrorState } from "../../../components/states.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { personalizeApi, useConnectorAction, useConnectors } from "../api.ts";
import { SettingsPage } from "../settings-layout.tsx";
import { AddConnectorDialog, type AddDraft } from "./add-connector-dialog.tsx";
import { ConnectorDetail } from "./connector-detail.tsx";
import { ConnectorLogo } from "./connector-logo.tsx";
import { connectorState } from "./connector-state.ts";
import { ConnectorsSkeleton } from "../settings-skeletons.tsx";

function describe(connector: Connector, t: (key: MessageKey, vars?: Record<string, string | number>) => string) {
  const state = connectorState(connector, t);
  return connector.companyManaged ? `${t("connectors.fromCompany")} · ${state}` : state;
}

function ConnectorRow({ connector, picked, onPick }: { connector: Connector; picked: boolean; onPick: () => void }) {
  const { t, plural } = useI18n();
  const reconnect = useConnectorAction(() => personalizeApi.connectConnector(connector.id));
  const failing = connector.enabled && (connector.status === "needs_auth" || connector.status === "error");
  return (
    <div className={`li${picked ? " picked" : ""}`} style={{ cursor: "pointer" }} onClick={onPick}>
      <ConnectorLogo
        name={connector.name}
        catalogId={connector.catalogId}
        url={connector.url}
        local={connector.transport === "stdio"}
      />
      <button
        className="grow"
        style={{ flex: 1, minWidth: 0, border: 0, background: "transparent", padding: 0, textAlign: "left" }}
        aria-pressed={picked}
        onClick={(event) => {
          event.stopPropagation();
          onPick();
        }}
      >
        <div className="tt">{connector.name}</div>
        <div
          className={`dd${connector.transport === "stdio" && connector.status === "ready" ? " mono" : ""}`}
          style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 12.5 }}
        >
          {describe(connector, t)}
        </div>
      </button>
      {failing ? (
        <button
          className="btn sm"
          disabled={reconnect.isPending}
          onClick={(event) => {
            event.stopPropagation();
            reconnect.mutate(undefined);
          }}
        >
          {reconnect.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
          {connector.status === "needs_auth" ? t("connectors.signIn") : t("connectors.reconnect")}
        </button>
      ) : connector.transport === "stdio" ? (
        <span className="tag local">{t("connectors.thisComputer")}</span>
      ) : connector.status === "ready" && connector.enabled ? (
        <span className="tag">{plural("connectors.toolCount", connector.tools.length)}</span>
      ) : null}
    </div>
  );
}

function CompanyCalled({ connectors }: { connectors: CompanyCalledConnector[] }) {
  const { t } = useI18n();
  return (
    <section style={{ marginTop: 18 }} aria-labelledby="connectors-company-title">
      <h2 className="h2" id="connectors-company-title" style={{ margin: "0 0 4px" }}>
        {t("connectors.companyTitle")}
      </h2>
      <p className="faint" style={{ margin: "0 0 10px", fontSize: 13 }}>
        {t("connectors.companyHelp")}
      </p>
      <div className="card list">
        {connectors.map((connector) => (
          <div className="li" key={connector.id}>
            <ConnectorLogo name={connector.name} catalogId={connector.catalogId} url={connector.url} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="tt">{connector.name}</div>
              <div className="dd" style={{ fontSize: 12.5 }}>
                {connector.identity === "polen"
                  ? t("connectors.companyIdentityPolen")
                  : t("connectors.companyIdentityShared")}
              </div>
            </div>
            <span className="tag">{t("connectors.fromCompany")}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function Catalog({
  catalog,
  connectors,
  onAdd,
}: {
  catalog: CatalogConnector[];
  connectors: Connector[];
  onAdd: (entry: CatalogConnector) => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const added = new Set(connectors.map((connector) => connector.catalogId));
  const shown = catalog.filter(
    (entry) => !added.has(entry.id) && entry.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <section>
      <div className="row" style={{ margin: "22px 0 10px", flexWrap: "wrap" }}>
        <h2 className="h2">{t("connectors.addMore")}</h2>
        <span className="sp" />
        <div className="field" style={{ height: 30, width: 220 }}>
          <SearchIcon size={14} className="faint" />
          <input
            aria-label={t("connectors.search")}
            placeholder={t("connectors.searchCount", { count: catalog.length })}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="faint" style={{ fontSize: 13 }}>
          {t("connectors.searchEmpty")}
        </p>
      ) : (
        <div className="catalog-grid">
          {shown.map((entry) => (
            <button
              key={entry.id}
              className="card row catalog-card"
              onClick={() => onAdd(entry)}
              aria-label={t("connectors.addNamed", { name: entry.name })}
            >
              <ConnectorLogo name={entry.name} catalogId={entry.id} url={entry.url} />
              <span style={{ flex: 1, minWidth: 0, textAlign: "left" }}>{entry.name}</span>
              {entry.transport === "stdio" ? <TerminalIcon size={14} className="faint" /> : null}
              <PlusIcon size={14} className="faint" />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export function ConnectorsScreen() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const connectors = useConnectors();
  const [draft, setDraft] = useState<AddDraft | null>(null);
  const quickAdd = useConnectorAction((entry: CatalogConnector) =>
    personalizeApi.createConnector({
      transport: "http",
      name: entry.name,
      url: entry.url ?? "",
      catalogId: entry.id,
    }),
  );
  const selectedId = params.get("selected");
  const signInFailed = params.get("signIn") === "failed";
  const list = useMemo(() => connectors.data?.connectors ?? [], [connectors.data]);
  const selected = list.find((connector) => connector.id === selectedId) ?? list[0] ?? null;

  const pick = (id: string) => setParams({ selected: id }, { replace: true });

  const actions = (
    <>
      <button className="btn sm" onClick={() => setDraft({ transport: "http", name: "", url: "" })}>
        <LinkSimpleIcon size={14} />
        {t("connectors.addUrl")}
      </button>
      {connectors.data?.canRunCommands ? (
        <button className="btn sm" onClick={() => setDraft({ transport: "stdio", name: "", command: "" })}>
          <TerminalIcon size={14} />
          {t("connectors.addCommand")}
        </button>
      ) : null}
    </>
  );

  return (
    <SettingsPage title={t("settings.connectors")} help={<p>{t("connectors.intro")}</p>} actions={actions}>
      {connectors.isLoading ? (
        <ConnectorsSkeleton />
      ) : connectors.error || !connectors.data ? (
        <ErrorState error={connectors.error} onRetry={() => void connectors.refetch()} />
      ) : (
        <div className="connectors-grid">
          <div style={{ gridArea: "list", minWidth: 0 }}>
            {signInFailed ? (
              <div className="notice error" role="alert" style={{ marginBottom: 12 }}>
                <WarningCircleIcon size={18} />
                <div className="nx" style={{ fontSize: 13 }}>
                  {t("connectors.signInFailed")}
                </div>
              </div>
            ) : null}
            {quickAdd.isPending ? (
              <div className="notice info" role="status" style={{ marginBottom: 12 }}>
                <CircleNotchIcon size={18} className="spin" />
                <div className="nx" style={{ fontSize: 13 }}>
                  {t("connectors.connecting")}
                </div>
              </div>
            ) : null}
            {list.length === 0 ? (
              <div className="card">
                <EmptyState icon={<PlugsIcon size={24} />} title={t("connectors.emptyTitle")}>
                  <p className="sub2">{t("connectors.emptyHelp")}</p>
                </EmptyState>
              </div>
            ) : (
              <div className="card list">
                {list.map((connector) => (
                  <ConnectorRow
                    key={connector.id}
                    connector={connector}
                    picked={connector.id === selected?.id}
                    onPick={() => pick(connector.id)}
                  />
                ))}
              </div>
            )}
            {connectors.data.company && connectors.data.company.length > 0 ? (
              <CompanyCalled connectors={connectors.data.company} />
            ) : null}
          </div>
          {selected ? (
            <div style={{ gridArea: "detail", minWidth: 0 }}>
              <ConnectorDetail key={selected.id} connector={selected} />
            </div>
          ) : null}
          <div style={{ gridArea: "catalog", minWidth: 0 }}>
            <Catalog
              catalog={connectors.data.catalog}
              connectors={list}
              onAdd={(entry) =>
                entry.transport === "http"
                  ? quickAdd.mutate(entry, {
                      onSuccess: (result) => {
                        if ("connector" in result && !result.authUrl) pick(result.connector.id);
                      },
                    })
                  : setDraft({
                      transport: "stdio",
                      name: entry.name,
                      command: entry.command ?? "",
                      catalogId: entry.id,
                    })
              }
            />
          </div>
        </div>
      )}
      {draft ? (
        <AddConnectorDialog
          draft={draft}
          onClose={() => setDraft(null)}
          onAdded={(id) => {
            setDraft(null);
            pick(id);
          }}
        />
      ) : null}
    </SettingsPage>
  );
}
