import { CaretDownIcon, CaretRightIcon, CircleNotchIcon } from "@phosphor-icons/react";
import {
  ArrowClockwiseIcon,
  ProhibitIcon,
  SignInIcon,
  TrashIcon,
  WarningCircleIcon,
} from "../../../components/icons.tsx";
import { useEffect, useId, useRef, useState } from "react";
import type { Connector, ToolRule } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../../lib/i18n.tsx";
import { personalizeApi, useConnectorAction } from "../api.ts";
import { GitHubConnect, useGitHubStatus } from "../../code/github-connect.tsx";
import { ConnectorLogo } from "./connector-logo.tsx";
import { toolRuleLabels, toolRules } from "./connector-state.ts";

function ToolRow({ connector, tool }: { connector: Connector; tool: Connector["tools"][number] }) {
  const { t } = useI18n();
  const save = useConnectorAction((rule: ToolRule) => personalizeApi.setToolRule(connector.id, tool.name, rule));
  return (
    <div className="row" style={{ padding: "8px 0", borderBottom: "1px solid var(--line2)", fontSize: 13, gap: 8 }}>
      <div style={{ flex: 1, minWidth: 0 }} title={tool.description}>
        {tool.title ? (
          <div style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {tool.title}
          </div>
        ) : null}
        <div
          className={tool.title ? "mono faint" : "mono"}
          style={{
            fontSize: tool.title ? 11.5 : 12.5,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {tool.name}
        </div>
        {tool.destructive ? (
          <span className="faint" style={{ fontSize: 11.5 }}>
            {t("connectors.destructive")}
          </span>
        ) : null}
      </div>
      <div className="seg" role="radiogroup" aria-label={t("connectors.ruleFor", { tool: tool.title ?? tool.name })}>
        {toolRules.map((rule) => (
          <button
            key={rule}
            role="radio"
            aria-checked={tool.rule === rule}
            className={tool.rule === rule ? "on" : ""}
            disabled={save.isPending}
            onClick={() => tool.rule !== rule && save.mutate(rule)}
          >
            {t(toolRuleLabels[rule])}
          </button>
        ))}
      </div>
    </div>
  );
}

const tokenFixes: ReadonlySet<Connector["errorCode"]> = new Set([
  "github_token_needed",
  "sign_in_unsupported",
  "auth_failed",
]);

function TokenForm({ saving, onToken }: { saving: boolean; onToken: (token: string) => void }) {
  const { t } = useI18n();
  const [token, setToken] = useState("");
  return (
    <form
      className="row connector-token-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!token.trim()) return;
        onToken(token.trim());
        setToken("");
      }}
    >
      <div className="field mono connector-token-field">
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          aria-label={t("connectors.token")}
          placeholder={t("connectors.token")}
          value={token}
          onChange={(event) => setToken(event.target.value)}
        />
      </div>
      <button type="submit" className="btn sm" disabled={saving || !token.trim()}>
        {saving ? <CircleNotchIcon size={14} className="spin" /> : null}
        {t("connectors.saveTokenAndConnect")}
      </button>
    </form>
  );
}

export function ConnectorErrorNotice({
  connector,
  onGitHubLinked,
  onToken,
  savingToken = false,
}: {
  connector: Pick<Connector, "errorCode" | "errorDetail">;
  onGitHubLinked: () => void;
  onToken?: (token: string) => void;
  savingToken?: boolean;
}) {
  const { t } = useI18n();
  const linkNeeded = connector.errorCode === "github_link_needed";
  const github = useGitHubStatus(linkNeeded);
  const linked = Boolean(github.data?.connected);
  const reconnected = useRef(false);

  useEffect(() => {
    if (!linkNeeded || !linked || reconnected.current) return;
    reconnected.current = true;
    onGitHubLinked();
  }, [linkNeeded, linked, onGitHubLinked]);

  return (
    <div style={{ marginTop: 14 }}>
      <div className="notice error" role="alert">
        <WarningCircleIcon size={18} />
        <div className="nx connector-error-text">
          {t(`connectors.error.${connector.errorCode ?? "unknown"}` as MessageKey)}
          {connector.errorDetail ? (
            <details className="connector-error-details">
              <summary>{t("connectors.errorDetails")}</summary>
              <code className="mono">{connector.errorDetail}</code>
            </details>
          ) : null}
        </div>
      </div>
      {onToken && tokenFixes.has(connector.errorCode) ? <TokenForm saving={savingToken} onToken={onToken} /> : null}
      {linkNeeded && github.data && !github.data.connected ? (
        <div style={{ marginTop: 10 }}>
          <GitHubConnect status={github.data} />
        </div>
      ) : null}
    </div>
  );
}

export function ConnectorDetail({ connector }: { connector: Connector }) {
  const { t } = useI18n();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsId = useId();
  const toggle = useConnectorAction((enabled: boolean) => personalizeApi.updateConnector(connector.id, { enabled }));
  const reconnect = useConnectorAction(() => personalizeApi.connectConnector(connector.id));
  const removeToken = useConnectorAction(() => personalizeApi.updateConnector(connector.id, { token: null }));
  const saveToken = useConnectorAction((token: string) => personalizeApi.updateConnector(connector.id, { token }));
  const remove = useConnectorAction(() => personalizeApi.removeConnector(connector.id));
  const busy = toggle.isPending || reconnect.isPending || remove.isPending || saveToken.isPending;

  return (
    <div className="card" style={{ padding: "16px 18px" }}>
      <div className="row" style={{ gap: 10 }}>
        <ConnectorLogo
          name={connector.name}
          catalogId={connector.catalogId}
          url={connector.url}
          local={connector.transport === "stdio"}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 className="h2">{connector.name}</h2>
          <div
            className="faint mono"
            style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
            title={connector.url ?? connector.command ?? ""}
          >
            {connector.url ?? connector.command}
          </div>
        </div>
        <button
          className="tog"
          role="switch"
          aria-checked={connector.enabled}
          aria-label={t("connectors.enabled", { name: connector.name })}
          disabled={busy || (connector.companyBlocked && !connector.enabled)}
          onClick={() => toggle.mutate(!connector.enabled)}
        />
      </div>

      {connector.companyBlocked ? (
        <div className="notice" style={{ marginTop: 14 }}>
          <ProhibitIcon size={18} />
          <div className="nx" style={{ fontSize: 13, flex: 1 }}>
            {t("connectors.companyBlocked")}
          </div>
        </div>
      ) : connector.status === "needs_auth" ? (
        <div className="notice" style={{ marginTop: 14 }}>
          <SignInIcon size={18} />
          <div className="nx" style={{ fontSize: 13, flex: 1 }}>
            {t("connectors.needsSignIn")}
          </div>
          <button className="btn sm" disabled={busy} onClick={() => reconnect.mutate(undefined)}>
            {t("connectors.signIn")}
          </button>
        </div>
      ) : connector.status === "error" ? (
        <ConnectorErrorNotice
          connector={connector}
          onGitHubLinked={() => reconnect.mutate(undefined)}
          onToken={(token) => saveToken.mutate(token)}
          savingToken={saveToken.isPending}
        />
      ) : null}

      {connector.status !== "checking" && connector.tools.length > 0 ? (
        <>
          <button
            type="button"
            className="sh connector-tools-toggle"
            aria-expanded={toolsOpen}
            aria-controls={toolsOpen ? toolsId : undefined}
            onClick={() => setToolsOpen((open) => !open)}
          >
            {toolsOpen ? <CaretDownIcon size={13} /> : <CaretRightIcon size={13} />}
            {t("connectors.tools")}
            <span className="connector-tools-count">{connector.tools.length}</span>
          </button>
          {toolsOpen ? (
            <div id={toolsId}>
              {connector.tools.map((tool) => (
                <ToolRow key={tool.name} connector={connector} tool={tool} />
              ))}
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className="sh" style={{ paddingLeft: 0 }}>
            {t("connectors.tools")}
          </div>
          {connector.status === "checking" ? (
            <div className="row muted" style={{ fontSize: 13, gap: 8 }}>
              <CircleNotchIcon size={14} className="spin" />
              {t("connectors.connecting")}
            </div>
          ) : (
            <p className="faint" style={{ fontSize: 12.5, margin: 0 }}>
              {connector.status === "ready" ? t("connectors.noTools") : t("connectors.toolsAfterConnect")}
            </p>
          )}
        </>
      )}
      {connector.envNames.length > 0 ? (
        <p className="faint" style={{ fontSize: 12, marginTop: 10 }}>
          {t("connectors.envSaved", { names: connector.envNames.join(", ") })}
        </p>
      ) : null}

      <div className="row" style={{ marginTop: 16, gap: 8, flexWrap: "wrap" }}>
        <button
          className="btn sm"
          disabled={busy || !connector.enabled || connector.companyBlocked}
          onClick={() => reconnect.mutate(undefined)}
        >
          {reconnect.isPending ? <CircleNotchIcon size={14} className="spin" /> : <ArrowClockwiseIcon size={14} />}
          {t("connectors.checkAgain")}
        </button>
        {connector.hasToken ? (
          <button className="btn sm g" disabled={busy} onClick={() => removeToken.mutate(undefined)}>
            {t("connectors.removeToken")}
          </button>
        ) : null}
        <span className="sp" />
        {connector.companyManaged ? (
          <span className="faint" style={{ fontSize: 12.5 }}>
            {t("connectors.companyManagedNote")}
          </span>
        ) : (
          <button
            className="btn sm danger"
            disabled={busy}
            onClick={() => (confirmRemove ? remove.mutate(undefined) : setConfirmRemove(true))}
          >
            <TrashIcon size={14} />
            {confirmRemove ? t("connectors.removeConfirm") : t("common.remove")}
          </button>
        )}
      </div>
    </div>
  );
}
