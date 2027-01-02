import { ArrowClockwiseIcon, KeyIcon, TrashIcon } from "../../components/icons.tsx";
import { useCallback, useState } from "react";
import type { Connector, ConnectorTool, ToolRule } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { personalizeApi, useConnectorAction } from "../../screens/personalize/api.ts";
import { ConnectorErrorNotice } from "../../screens/personalize/connectors/connector-detail.tsx";
import { toolRuleLabels, toolRules } from "../../screens/personalize/connectors/connector-state.ts";
import { DeleteChoice } from "../chats/chat-actions.tsx";
import { ChoiceSheet } from "../choice-sheet.tsx";
import { useLeave } from "../leave.ts";
import { PhoneRoom } from "../room.tsx";
import { OpenRow, SwitchRow } from "../rows.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";
import { connectorsPath, ConnectorTile } from "./connector-parts.tsx";
import { SettingsPart } from "./settings-part.tsx";
import "./settings.css";

function ToolLine({ connector, tool }: { connector: Connector; tool: ConnectorTool }) {
  const { t } = useI18n();
  const [choosing, setChoosing] = useState(false);
  const stop = useCallback(() => setChoosing(false), []);
  const save = useConnectorAction((rule: ToolRule) => personalizeApi.setToolRule(connector.id, tool.name, rule));
  const rule = save.isPending ? save.variables : tool.rule;
  const facts = [tool.title ? tool.name : null, tool.destructive ? t("connectors.destructive") : null];
  return (
    <>
      <OpenRow
        label={tool.title || tool.name}
        line={save.isError ? t("prefs.saveFailed") : facts.filter(Boolean).join(" · ")}
        value={t(toolRuleLabels[rule])}
        onOpen={() => setChoosing(true)}
      />
      {choosing ? (
        <ChoiceSheet
          title={tool.title || tool.name}
          options={toolRules.map((value) => ({ value, label: t(toolRuleLabels[value]) }))}
          value={rule}
          onPick={(next) => save.mutate(next, { onError: () => feel("wrong") })}
          onClose={stop}
        />
      ) : null}
    </>
  );
}

function Tools({ connector }: { connector: Connector }) {
  const { t } = useI18n();
  const { status, tools } = connector;
  return (
    <SettingsPart title={t("connectors.tools")} count={tools.length}>
      {status === "checking" ? (
        <p className="ph-help" role="status">
          {t("connectors.connecting")}
        </p>
      ) : tools.length === 0 ? (
        <p className="ph-help">{t(status === "ready" ? "connectors.noTools" : "connectors.toolsAfterConnect")}</p>
      ) : (
        <div className="ph-group">
          {tools.map((tool) => (
            <ToolLine key={tool.name} connector={connector} tool={tool} />
          ))}
        </div>
      )}
    </SettingsPart>
  );
}

function Removing({ connector, onClose }: { connector: Connector; onClose: () => void }) {
  const { t } = useI18n();
  const leave = useLeave(connectorsPath);
  const remove = useConnectorAction(() => personalizeApi.removeConnector(connector.id));
  return (
    <Sheet title={t("phoneScreens.settings.removeQuestion", { name: connector.name })} onClose={onClose}>
      {(close) => (
        <DeleteChoice
          label={t("common.remove")}
          onDone={close}
          onDelete={async () => {
            await remove.mutateAsync(undefined);
            leave();
          }}
        />
      )}
    </Sheet>
  );
}

export function PhoneConnectorScreen({ connector, signInFailed }: { connector: Connector; signInFailed: boolean }) {
  const { t } = useI18n();
  const [removing, setRemoving] = useState(false);
  const stop = useCallback(() => setRemoving(false), []);
  const toggle = useConnectorAction((enabled: boolean) => personalizeApi.updateConnector(connector.id, { enabled }));
  const reconnect = useConnectorAction(() => personalizeApi.connectConnector(connector.id));
  const token = useConnectorAction((next: string | null) =>
    personalizeApi.updateConnector(connector.id, { token: next }),
  );
  const busy = toggle.isPending || reconnect.isPending || token.isPending;
  const failed = toggle.isError || reconnect.isError || token.isError;
  const wrong = { onError: () => feel("wrong") };
  const on = toggle.isPending ? toggle.variables : connector.enabled;
  const { name, companyBlocked, companyManaged, status } = connector;
  return (
    <PhoneRoom key={connector.id} parent={connectorsPath}>
      <div className="ph-connector-head">
        <ConnectorTile connector={connector} />
        <span className="ph-grow">
          <h1 className="ph-connector-name">{name}</h1>
          <span className="ph-item-line ph-cut">{connector.url ?? connector.command}</span>
        </span>
      </div>
      <div className="ph-group">
        <SwitchRow
          label={t("connectors.enabled", { name })}
          on={on}
          disabled={busy || (companyBlocked && !connector.enabled)}
          onChange={() => toggle.mutate(!connector.enabled, wrong)}
        />
      </div>
      {signInFailed ? (
        <p className="ph-help ph-failed" role="alert">
          {t("connectors.signInFailed")}
        </p>
      ) : null}
      {failed ? (
        <p className="ph-help ph-failed" role="alert">
          {t("prefs.saveFailed")}
        </p>
      ) : null}
      {companyBlocked ? (
        <p className="ph-help">{t("connectors.companyBlocked")}</p>
      ) : status === "needs_auth" ? (
        <div className="ph-connector-need">
          <p>{t("connectors.needsSignIn")}</p>
          <button
            type="button"
            className="ph-bt go"
            disabled={busy}
            onClick={() => {
              feel("tap");
              reconnect.mutate(undefined, wrong);
            }}
          >
            {t("connectors.signIn")}
          </button>
        </div>
      ) : status === "error" ? (
        <div className="ph-settings">
          <ConnectorErrorNotice
            connector={connector}
            onGitHubLinked={() => reconnect.mutate(undefined)}
            onToken={(next) => token.mutate(next)}
            savingToken={token.isPending}
          />
        </div>
      ) : null}
      <Tools connector={connector} />
      {connector.envNames.length > 0 ? (
        <p className="ph-help">{t("connectors.envSaved", { names: connector.envNames.join(", ") })}</p>
      ) : null}
      <div className="ph-group ph-connector-acts">
        <OpenRow
          icon={ArrowClockwiseIcon}
          label={t(reconnect.isPending ? "connectors.connecting" : "connectors.checkAgain")}
          acts
          disabled={busy || !connector.enabled || companyBlocked}
          onOpen={() => reconnect.mutate(undefined, wrong)}
        />
        {connector.hasToken ? (
          <OpenRow
            icon={KeyIcon}
            label={t("connectors.removeToken")}
            acts
            disabled={busy}
            onOpen={() => token.mutate(null, wrong)}
          />
        ) : null}
        {companyManaged ? null : (
          <OpenRow
            icon={TrashIcon}
            label={t("common.remove")}
            acts
            danger
            disabled={busy}
            onOpen={() => setRemoving(true)}
          />
        )}
      </div>
      {companyManaged ? <p className="ph-help">{t("connectors.companyManagedNote")}</p> : null}
      {removing ? <Removing connector={connector} onClose={stop} /> : null}
    </PhoneRoom>
  );
}
