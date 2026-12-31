import type { Connector } from "@polen/shared";
import { useI18n } from "../../../lib/i18n.tsx";
import { connectorAbilities } from "./agent-connectors.ts";

function Few({ names }: { names: string[] }) {
  const { t } = useI18n();
  const shown = names.slice(0, 2).join(", ");
  return (
    <>
      {shown}
      {names.length > 2 ? ` ${t("personalAgent.settings.more", { count: names.length - 2 })}` : ""}
    </>
  );
}

export function ConnectorAbilities({ connector }: { connector: Connector }) {
  const { t } = useI18n();
  const { alone, asks } = connectorAbilities(connector);
  return (
    <>
      {alone.length > 0 ? (
        <>
          {t("personalAgent.settings.alone")}{" "}
          <b>
            <Few names={alone} />
          </b>
        </>
      ) : null}
      {alone.length > 0 ? " · " : null}
      {asks.length > 0 ? (
        <>
          {t("personalAgent.settings.asks")}{" "}
          <span className="ok">
            <Few names={asks} />
          </span>
        </>
      ) : (
        t("personalAgent.settings.neverChanges")
      )}
    </>
  );
}
