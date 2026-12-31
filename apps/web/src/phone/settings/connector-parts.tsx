import { Link } from "react-router";
import type { Connector } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { personalizeApi, useConnectorAction } from "../../screens/personalize/api.ts";
import { ConnectorLogo } from "../../screens/personalize/connectors/connector-logo.tsx";
import { connectorFails, connectorState } from "../../screens/personalize/connectors/connector-state.ts";
import { feel } from "../touch.ts";

export const connectorsPath = "/settings/connectors";
export const pickedParam = "selected";

export function connectorPath(id: string): string {
  return `${connectorsPath}?${pickedParam}=${encodeURIComponent(id)}`;
}

export function ConnectorTile({
  connector: { name, catalogId, url, transport },
}: {
  connector: Pick<Connector, "name" | "catalogId" | "url"> & { transport?: Connector["transport"] };
}) {
  return (
    <span className="ph-tile" aria-hidden="true">
      <ConnectorLogo name={name} catalogId={catalogId} url={url} local={transport === "stdio"} size={20} />
    </span>
  );
}

function useStateLine(connector: Connector): string {
  const { t, plural } = useI18n();
  const works = connector.enabled && !connector.companyBlocked && connector.status === "ready";
  return works && connector.tools.length > 0
    ? plural("connectors.toolCount", connector.tools.length)
    : connectorState(connector, t);
}

function RowSwitch({
  connector,
  toggle,
}: {
  connector: Connector;
  toggle: ReturnType<typeof useConnectorAction<boolean>>;
}) {
  const { t } = useI18n();
  const on = toggle.isPending ? toggle.variables : connector.enabled;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={t("connectors.enabled", { name: connector.name })}
      className="ph-row-switch"
      disabled={toggle.isPending || (connector.companyBlocked && !connector.enabled)}
      onClick={() => {
        feel("pick");
        toggle.mutate(!connector.enabled, { onError: () => feel("wrong") });
      }}
    >
      <span className="ph-switch" data-on={on} aria-hidden="true" />
    </button>
  );
}

export function ConnectorRow({ connector }: { connector: Connector }) {
  const { t } = useI18n();
  const line = useStateLine(connector);
  const toggle = useConnectorAction((enabled: boolean) => personalizeApi.updateConnector(connector.id, { enabled }));
  const reconnect = useConnectorAction(() => personalizeApi.connectConnector(connector.id));
  const fails = connectorFails(connector);
  return (
    <div className="ph-item" data-el={`connector-${connector.id}`}>
      <Link
        className="ph-row-open ph-connector-open"
        to={connectorPath(connector.id)}
        draggable={false}
        onClick={() => feel("tap")}
      >
        <ConnectorTile connector={connector} />
        <span className="ph-grow">
          <span className="ph-item-title ph-cut">{connector.name}</span>
          <span
            className={fails && connector.status === "error" ? "ph-item-line ph-two ph-failed" : "ph-item-line ph-two"}
          >
            {line}
          </span>
          {toggle.isError || reconnect.isError ? (
            <span className="ph-item-line ph-failed" role="alert">
              {t("prefs.saveFailed")}
            </span>
          ) : null}
        </span>
      </Link>
      {fails ? (
        <button
          type="button"
          className="ph-section-go"
          disabled={reconnect.isPending}
          aria-label={`${t(connector.status === "needs_auth" ? "connectors.signIn" : "connectors.reconnect")}: ${connector.name}`}
          onClick={() => {
            feel("tap");
            reconnect.mutate(undefined, { onError: () => feel("wrong") });
          }}
        >
          {t(connector.status === "needs_auth" ? "connectors.signIn" : "connectors.reconnect")}
        </button>
      ) : (
        <RowSwitch connector={connector} toggle={toggle} />
      )}
    </div>
  );
}
