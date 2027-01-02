import { PlusIcon } from "@phosphor-icons/react";
import { LinkIcon, PlugsIcon, SearchIcon, TerminalIcon } from "../../components/icons.tsx";
import { useCallback, useState } from "react";
import { useSearchParams } from "react-router";
import type { CatalogConnector, CompanyCalledConnector, Connector } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useConnectFromCatalog, useConnectors } from "../../screens/personalize/api.ts";
import {
  AddConnectorForm,
  addingWords,
  type AddDraft,
} from "../../screens/personalize/connectors/add-connector-dialog.tsx";
import { connectorFails } from "../../screens/personalize/connectors/connector-state.ts";
import { useBackCloses } from "../back-guard.tsx";
import { FindLine } from "../find-line.tsx";
import { MenuButton } from "../menu-button.tsx";
import { PhoneRoom } from "../room.tsx";
import { useKeptScroll } from "../scroller.ts";
import { Sheet } from "../sheet.tsx";
import { PhoneBlank, PhoneListError, PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { ConnectorRow, ConnectorTile, pickedParam } from "./connector-parts.tsx";
import { PhoneConnectorScreen } from "./connector-screen.tsx";
import { SettingsPart } from "./settings-part.tsx";
import "./settings.css";

const firstOffers = 8;

type Connectors = { connectors: Connector[]; company?: CompanyCalledConnector[]; catalog: CatalogConnector[] };

export function connectorSections({ connectors, company, catalog }: Connectors, query = "") {
  const wanted = query.trim().toLowerCase();
  const matches = ({ name }: { name: string }) => name.toLowerCase().includes(wanted);
  const added = new Set(connectors.map(({ catalogId }) => catalogId));
  const found = connectors.filter(matches);
  const order = [...found.filter(connectorFails), ...found.filter((connector) => !connectorFails(connector))];
  return {
    own: order.filter(({ companyManaged }) => !companyManaged),
    managed: order.filter(({ companyManaged }) => companyManaged),
    called: (company ?? []).filter(matches),
    offers: catalog.filter((entry) => !added.has(entry.id) && matches(entry)),
  };
}

function CalledRow({ connector }: { connector: CompanyCalledConnector }) {
  const { t } = useI18n();
  return (
    <div className="ph-item">
      <ConnectorTile connector={connector} />
      <span className="ph-grow">
        <span className="ph-item-title ph-cut">{connector.name}</span>
        <span className="ph-item-line ph-two">
          {t(connector.identity === "polen" ? "connectors.companyIdentityPolen" : "connectors.companyIdentityShared")}
        </span>
      </span>
    </div>
  );
}

function OfferRow({
  entry,
  onDraft,
  onAdded,
}: {
  entry: CatalogConnector;
  onDraft: (draft: AddDraft) => void;
  onAdded: (id: string) => void;
}) {
  const { t } = useI18n();
  const connect = useConnectFromCatalog();
  const add = () => {
    feel("tap");
    if (entry.transport === "stdio")
      return onDraft({ transport: "stdio", name: entry.name, command: entry.command ?? "", catalogId: entry.id });
    connect.mutate(entry, {
      onSuccess: (result) => {
        if ("connector" in result && !result.authUrl) {
          feel("done");
          onAdded(result.connector.id);
        }
      },
      onError: () => feel("wrong"),
    });
  };
  return (
    <button
      type="button"
      className="ph-item"
      disabled={connect.isPending}
      aria-label={t("connectors.addNamed", { name: entry.name })}
      onClick={add}
    >
      <ConnectorTile connector={{ ...entry, catalogId: entry.id }} />
      <span className="ph-grow">
        <span className="ph-item-title ph-cut">{entry.name}</span>
        {connect.isPending || connect.isError ? (
          <span className={connect.isError ? "ph-item-line ph-failed" : "ph-item-line"} role="status">
            {t(connect.isError ? "personalAgent.settings.connectFailed" : "connectors.connecting")}
          </span>
        ) : null}
      </span>
      <PlusIcon size={20} weight="bold" className="ph-faint" aria-hidden="true" />
    </button>
  );
}

export function ConnectorLists({
  data,
  query,
  onDraft,
  onAdded,
}: {
  data: Connectors;
  query: string | null;
  onDraft: (draft: AddDraft) => void;
  onAdded: (id: string) => void;
}) {
  const { t } = useI18n();
  const [whole, setWhole] = useState(false);
  const { own, managed, called, offers } = connectorSections(data, query ?? "");
  const finding = query !== null;
  const shown = finding || whole ? offers : offers.slice(0, firstOffers);
  if (finding && own.length + managed.length + called.length + offers.length === 0)
    return (
      <PhoneBlank
        title={t("phoneScreens.search.nothing", { query: query.trim() })}
        text={t("phoneScreens.search.nothingHelp")}
      >
        <button
          type="button"
          className="ph-bt"
          onClick={() => {
            feel("tap");
            onDraft({ transport: "http", name: query.trim(), url: "" });
          }}
        >
          {t("connectors.addUrl")}
        </button>
      </PhoneBlank>
    );
  return (
    <>
      {own.length > 0 ? (
        <div className="ph-led">
          {own.map((connector) => (
            <ConnectorRow key={connector.id} connector={connector} />
          ))}
        </div>
      ) : finding || managed.length + called.length > 0 ? null : (
        <PhoneBlank
          icon={<PlugsIcon size={30} weight="bold" />}
          title={t("connectors.emptyTitle")}
          text={t("connectors.emptyHelp")}
        />
      )}
      {managed.length + called.length > 0 ? (
        <SettingsPart title={t("connectors.companyTitle")} help={t("connectors.companyHelp")}>
          <div className="ph-led">
            {managed.map((connector) => (
              <ConnectorRow key={connector.id} connector={connector} />
            ))}
            {called.map((connector) => (
              <CalledRow key={connector.id} connector={connector} />
            ))}
          </div>
        </SettingsPart>
      ) : null}
      {offers.length > 0 ? (
        <SettingsPart title={t("connectors.addMore")}>
          <div className="ph-led">
            {shown.map((entry) => (
              <OfferRow key={entry.id} entry={entry} onDraft={onDraft} onAdded={onAdded} />
            ))}
          </div>
          {shown.length < offers.length ? (
            <button
              type="button"
              className="ph-bt ph-offers-more"
              onClick={() => {
                feel("tap");
                setWhole(true);
              }}
            >
              {t("phoneScreens.settings.allConnectors", { count: offers.length })}
            </button>
          ) : null}
        </SettingsPart>
      ) : null}
    </>
  );
}

function AddSheet({
  draft,
  onAdded,
  onClose,
}: {
  draft: AddDraft;
  onAdded: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { title, help } = addingWords(draft);
  return (
    <Sheet title={t(title)} sub={t(help)} onClose={onClose}>
      {(close) => (
        <div className="ph-settings ph-sheet-form">
          <AddConnectorForm draft={draft} onClose={close} onAdded={onAdded} />
        </div>
      )}
    </Sheet>
  );
}

export function PhoneConnectorsScreen() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const connectors = useConnectors();
  const [query, setQuery] = useState<string | null>(null);
  const [draft, setDraft] = useState<AddDraft | null>(null);
  const finding = query !== null;
  const stopFinding = useCallback(() => setQuery(null), []);
  const stopAdding = useCallback(() => setDraft(null), []);
  const { data } = connectors;
  const picked = data?.connectors.find(({ id }) => id === params.get(pickedParam));
  const signInFailed = params.get("signIn") === "failed";
  useBackCloses(finding && !picked, stopFinding);
  useKeptScroll("settings:connectors", data !== undefined && !finding && !picked);
  if (picked) return <PhoneConnectorScreen connector={picked} signInFailed={signInFailed} />;
  const added = (id: string) => {
    setDraft(null);
    setParams({ [pickedParam]: id });
  };
  const sheet = draft ? <AddSheet draft={draft} onAdded={added} onClose={stopAdding} /> : null;
  if (finding && data)
    return (
      <PhoneRoom
        key="find"
        top={<FindLine label={t("connectors.search")} query={query} onQuery={setQuery} onClose={stopFinding} />}
      >
        <h1 className="sr-only">{t("settings.connectors")}</h1>
        <ConnectorLists data={data} query={query} onDraft={setDraft} onAdded={added} />
        {sheet}
      </PhoneRoom>
    );
  return (
    <PhoneRoom
      refreshes
      key="list"
      parent="/settings"
      actions={
        <div className="ph-room-duo ph-glass">
          <button
            type="button"
            aria-label={t("connectors.search")}
            disabled={!data}
            onClick={() => {
              feel("tap");
              setQuery("");
            }}
          >
            <SearchIcon size={22} weight="bold" aria-hidden="true" />
          </button>
          <MenuButton
            label={t("phoneScreens.settings.addConnector")}
            icon={PlusIcon}
            direct
            entries={[
              {
                id: "address",
                icon: LinkIcon,
                label: t("connectors.addUrl"),
                onSelect: () => setDraft({ transport: "http", name: "", url: "" }),
              },
              ...(data?.canRunCommands
                ? [
                    {
                      id: "command",
                      icon: TerminalIcon,
                      label: t("connectors.addCommand"),
                      onSelect: () => setDraft({ transport: "stdio", name: "", command: "" }),
                    },
                  ]
                : []),
            ]}
          />
        </div>
      }
    >
      <h1 className="ph-room-name">{t("settings.connectors")}</h1>
      {signInFailed ? (
        <p className="ph-help ph-failed" role="alert">
          {t("connectors.signInFailed")}
        </p>
      ) : null}
      {connectors.isLoading ? (
        <PhoneListSkeleton label={t("phoneScreens.agent.settings.connectorsLoading")} />
      ) : !data ? (
        <PhoneListError
          error={connectors.error}
          title={t("phoneScreens.agent.settings.connectorsFailed")}
          text={t("phoneScreens.agent.settings.connectorsFailedHelp")}
          onRetry={() => connectors.refetch()}
        />
      ) : (
        <ConnectorLists data={data} query={null} onDraft={setDraft} onAdded={added} />
      )}
      {sheet}
    </PhoneRoom>
  );
}
