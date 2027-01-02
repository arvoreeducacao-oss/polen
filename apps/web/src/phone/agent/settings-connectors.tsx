import { CaretRightIcon } from "@phosphor-icons/react";
import { PlugsIcon, SearchIcon } from "../../components/icons.tsx";
import { useCallback, useState } from "react";
import { Link } from "react-router";
import type { CatalogConnector, Connector } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { agentConnectors, connectorNeed } from "../../screens/agents/personal/agent-connectors.ts";
import { ConnectorAbilities } from "../../screens/agents/personal/connector-abilities.tsx";
import { useConnectFromCatalog, useConnectors } from "../../screens/personalize/api.ts";
import { ConnectorLogo } from "../../screens/personalize/connectors/connector-logo.tsx";
import { useBackCloses } from "../back-guard.tsx";
import { FindLine } from "../find-line.tsx";
import { PhoneRoom, RoomButton } from "../room.tsx";
import { useKeptScroll } from "../scroller.ts";
import { PhoneBlank, PhoneListError, PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { settingsPath } from "./paths.ts";
import { LeadPart } from "./subject-parts.tsx";

function ConnectedRow({ connector }: { connector: Connector }) {
  const { t } = useI18n();
  const need = connectorNeed(connector);
  return (
    <Link
      className="ph-item"
      to={`/settings/connectors?selected=${encodeURIComponent(connector.id)}`}
      draggable={false}
      onClick={() => feel("tap")}
      data-el={`connector-${connector.id}`}
    >
      <span className="ph-tile" aria-hidden="true">
        <ConnectorLogo name={connector.name} catalogId={connector.catalogId} url={connector.url} size={20} />
      </span>
      <span className="ph-grow">
        <span className="ph-item-title ph-cut">{connector.name}</span>
        {need ? (
          <span className="ph-strip-line">
            <span className={need === "signIn" ? "ph-dot need" : "ph-dot"} aria-hidden="true" />
            {t(need === "signIn" ? "personalAgent.settings.signIn" : "personalAgent.settings.connectorOff")}
          </span>
        ) : null}
        <span className="ph-item-line ph-two">
          <ConnectorAbilities connector={connector} />
        </span>
      </span>
      <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
    </Link>
  );
}

function AvailableRow({ entry, offline }: { entry: CatalogConnector; offline: boolean }) {
  const { t } = useI18n();
  const connect = useConnectFromCatalog();
  return (
    <div className="ph-item" data-el={`available-${entry.id}`}>
      <span className="ph-tile" aria-hidden="true">
        <ConnectorLogo name={entry.name} catalogId={entry.id} url={entry.url} size={20} />
      </span>
      <span className="ph-grow">
        <span className="ph-item-title ph-cut">{entry.name}</span>
        {connect.isError ? (
          <span className="ph-item-line ph-failed" role="alert">
            {t("personalAgent.settings.connectFailed")}
          </span>
        ) : null}
      </span>
      <button
        type="button"
        className="ph-section-go"
        disabled={offline || connect.isPending}
        aria-label={`${t("personalAgent.settings.connect")}: ${entry.name}`}
        onClick={() => {
          feel("tap");
          connect.mutate(entry, { onError: () => feel("wrong") });
        }}
      >
        {t("personalAgent.settings.connect")}
      </button>
    </div>
  );
}

function ConnectorLists({ query, offline }: { query: string; offline: boolean }) {
  const { t } = useI18n();
  const connectors = useConnectors();
  if (connectors.isLoading) return <PhoneListSkeleton label={t("phoneScreens.agent.settings.connectorsLoading")} />;
  if (!connectors.data)
    return (
      <PhoneListError
        error={connectors.error}
        title={t("phoneScreens.agent.settings.connectorsFailed")}
        text={t("phoneScreens.agent.settings.connectorsFailedHelp")}
        onRetry={() => connectors.refetch()}
      />
    );
  const { all, connected, available } = agentConnectors(connectors.data, query);
  if (connected.length + available.length === 0 && query.trim())
    return <PhoneBlank title={t("personalAgent.settings.noMatch")} text={t("phoneScreens.search.nothingHelp")} />;
  return (
    <>
      {all.length === 0 ? (
        <PhoneBlank icon={<PlugsIcon size={30} weight="bold" />} title={t("personalAgent.settings.noConnected")} />
      ) : connected.length > 0 ? (
        <LeadPart title={t("personalAgent.settings.connected", { count: connected.length })}>
          <div className="ph-group ph-led" data-el="connected">
            {connected.map((connector) => (
              <ConnectedRow key={connector.id} connector={connector} />
            ))}
          </div>
        </LeadPart>
      ) : null}
      {available.length > 0 ? (
        <LeadPart title={t("personalAgent.settings.available")}>
          <div className="ph-group ph-led" data-el="available">
            {available.map((entry) => (
              <AvailableRow key={entry.id} entry={entry} offline={offline} />
            ))}
          </div>
        </LeadPart>
      ) : null}
    </>
  );
}

export function SettingsConnectors({ offline }: { offline: boolean }) {
  const { t } = useI18n();
  const [query, setQuery] = useState<string | null>(null);
  const finding = query !== null;
  const stopFinding = useCallback(() => setQuery(null), []);
  useBackCloses(finding, stopFinding);
  const loaded = useConnectors().data !== undefined;
  useKeptScroll("agent:connectors", loaded && !finding);
  const name = t("settings.connectors");
  if (finding)
    return (
      <PhoneRoom
        key="find"
        top={
          <FindLine label={t("personalAgent.settings.search")} query={query} onQuery={setQuery} onClose={stopFinding} />
        }
      >
        <h1 className="sr-only">{name}</h1>
        <ConnectorLists query={query} offline={offline} />
      </PhoneRoom>
    );
  return (
    <PhoneRoom
      key="list"
      parent={settingsPath}
      actions={
        <RoomButton
          label={t("personalAgent.settings.search")}
          onClick={() => {
            feel("tap");
            setQuery("");
          }}
        >
          <SearchIcon size={22} weight="bold" aria-hidden="true" />
        </RoomButton>
      }
    >
      <h1 className="ph-room-name">{name}</h1>
      <ConnectorLists query="" offline={offline} />
    </PhoneRoom>
  );
}
