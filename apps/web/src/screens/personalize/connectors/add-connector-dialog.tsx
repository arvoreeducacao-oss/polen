import { CircleNotchIcon } from "@phosphor-icons/react";
import { CheckCircleIcon, LockSimpleIcon, ShieldCheckIcon, WarningCircleIcon } from "../../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { CreateConnectorBody } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ApiError } from "../../../lib/api.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { companyApi, companyKeys } from "../../company/api.ts";
import { useCompanyMe } from "../../company/queries.ts";
import { personalizeApi, useConnectorAction } from "../api.ts";

export type AddDraft =
  | { transport: "http"; name: string; url: string; catalogId?: string }
  | { transport: "stdio"; name: string; command: string; catalogId?: string };

const knownErrors = new Set([
  "url_invalid",
  "url_insecure",
  "url_private",
  "command_invalid",
  "commands_unavailable",
  "company_blocked",
]);

export function parseEnvLines(text: string): Record<string, string> | null {
  const env: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const index = trimmed.indexOf("=");
    if (index <= 0) return null;
    const name = trimmed.slice(0, index).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return null;
    env[name] = trimmed.slice(index + 1);
  }
  return env;
}

export function AddConnectorForm({
  draft,
  onClose,
  onAdded,
}: {
  draft: AddDraft;
  onClose: () => void;
  onAdded: (id: string) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(draft.name);
  const [url, setUrl] = useState(draft.transport === "http" ? draft.url : "");
  const [token, setToken] = useState("");
  const [command, setCommand] = useState(draft.transport === "stdio" ? draft.command : "");
  const [envText, setEnvText] = useState("");
  const [envError, setEnvError] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const create = useConnectorAction((body: CreateConnectorBody) => personalizeApi.createConnector(body));
  const client = useQueryClient();
  const company = useCompanyMe().data;
  const ask = useMutation({
    mutationFn: () => companyApi.askConnector({ name: name.trim(), url: url.trim() }),
  });
  const allow = useMutation({
    mutationFn: () => companyApi.addConnector({ name: name.trim(), url: url.trim() }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: companyKeys.me });
      void client.invalidateQueries({ queryKey: companyKeys.connectors });
    },
  });

  useEffect(() => {
    first.current?.focus();
  }, []);

  const submit = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    send();
  };

  const send = () => {
    let body: CreateConnectorBody;
    if (draft.transport === "http") {
      body = {
        transport: "http",
        name: name.trim(),
        url: url.trim(),
        ...(token.trim() ? { token: token.trim() } : {}),
        ...(draft.catalogId ? { catalogId: draft.catalogId } : {}),
      };
    } else {
      const env = parseEnvLines(envText);
      setEnvError(env === null);
      if (env === null) return;
      body = {
        transport: "stdio",
        name: name.trim(),
        command: command.trim(),
        ...(Object.keys(env).length > 0 ? { env } : {}),
        ...(draft.catalogId ? { catalogId: draft.catalogId } : {}),
      };
    }
    create.mutate(body, {
      onSuccess: (result) => {
        if ("connector" in result && !result.authUrl) onAdded(result.connector.id);
      },
    });
  };

  const errorCode = create.error instanceof ApiError ? create.error.code : null;
  const errorKey = (
    errorCode && knownErrors.has(errorCode) ? `connectors.error.${errorCode}` : "prefs.saveFailed"
  ) as MessageKey;
  const ready = name.trim() && (draft.transport === "http" ? url.trim() : command.trim());
  const blockedAddress = errorCode === "company_blocked" && draft.transport === "http" && Boolean(company);
  const adminCanAllow = blockedAddress && company?.person.role === "admin";
  const memberCanAsk = blockedAddress && company?.person.role !== "admin";
  const askError = ask.error instanceof ApiError ? ask.error.code : null;
  const companyName = company?.company.name ?? "";
  const allowAndConnect = () => allow.mutate(undefined, { onSuccess: send });

  return (
    <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div>
        <label className="lbl" htmlFor="connector-name">
          {t("connectors.name")}
        </label>
        <div className="field">
          <input
            id="connector-name"
            ref={first}
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
      </div>
      {draft.transport === "http" ? (
        <>
          <div>
            <label className="lbl" htmlFor="connector-url">
              {t("connectors.url")}
            </label>
            <div className="field mono">
              <input
                id="connector-url"
                inputMode="url"
                spellCheck={false}
                placeholder="https://mcp.northwind.example/mcp"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
              />
            </div>
          </div>
          <div>
            <label className="lbl" htmlFor="connector-token">
              {t("connectors.token")}
            </label>
            <div className="field mono">
              <input
                id="connector-token"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={token}
                onChange={(event) => setToken(event.target.value)}
              />
            </div>
            <div className="help">{t("connectors.tokenHelp")}</div>
          </div>
        </>
      ) : (
        <>
          <div>
            <label className="lbl" htmlFor="connector-command">
              {t("connectors.command")}
            </label>
            <div className="field mono">
              <input
                id="connector-command"
                spellCheck={false}
                placeholder="npx -y @modelcontextprotocol/server-filesystem ~/Documents"
                value={command}
                onChange={(event) => setCommand(event.target.value)}
              />
            </div>
          </div>
          <div>
            <label className="lbl" htmlFor="connector-env">
              {t("connectors.env")}
            </label>
            <textarea
              id="connector-env"
              className={`settings-textarea mono${envError ? " err" : ""}`}
              style={{ minHeight: 80 }}
              spellCheck={false}
              placeholder="API_KEY=…"
              value={envText}
              onChange={(event) => setEnvText(event.target.value)}
            />
            <div className={`help${envError ? " err" : ""}`}>
              {envError ? t("connectors.envInvalid") : t("connectors.envHelp")}
            </div>
          </div>
        </>
      )}
      {create.isError && adminCanAllow ? (
        <div className="connector-allow" role="alert">
          <p className="connector-allow-text">
            <ShieldCheckIcon size={16} className="accent" />
            {t("connectors.blockedAdmin", { company: companyName })}
          </p>
          <div className="connector-allow-actions">
            <button
              type="button"
              className="btn p sm"
              disabled={!ready || allow.isPending || create.isPending}
              onClick={allowAndConnect}
            >
              {allow.isPending || create.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
              {t("connectors.allowAndConnect", { company: companyName })}
            </button>
            <span className="faint">{t("connectors.allowLogged")}</span>
          </div>
          {allow.isError ? (
            <div className="help err">
              <WarningCircleIcon size={14} />
              {t("connectors.allowFailed")}
            </div>
          ) : null}
        </div>
      ) : create.isError && memberCanAsk && ask.isSuccess ? (
        <div className="connector-allow connector-asked" role="status">
          <p className="connector-allow-text">
            <CheckCircleIcon size={16} className="accent" />
            {t("connectors.asked")}
          </p>
        </div>
      ) : create.isError && memberCanAsk ? (
        <div className="connector-allow" role="alert">
          <p className="connector-allow-text">
            <LockSimpleIcon size={16} className="muted" />
            {t("connectors.blockedAsk", { company: companyName })}
          </p>
          <div className="connector-allow-actions">
            <button type="button" className="btn p sm" disabled={!ready || ask.isPending} onClick={() => ask.mutate()}>
              {ask.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
              {t("connectors.ask")}
            </button>
            <span className="faint">{t("connectors.askHint")}</span>
          </div>
          {ask.isError ? (
            <div className="help err">
              <WarningCircleIcon size={14} />
              {t(askError === "already_allowed" ? "connectors.askAlreadyAllowed" : "connectors.askFailed")}
            </div>
          ) : null}
        </div>
      ) : create.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t(errorKey)}
        </div>
      ) : null}
      <div className="dialog-actions">
        <span className="sp" />
        {ask.isSuccess ? (
          <button type="button" className="btn" onClick={onClose}>
            {t("common.close")}
          </button>
        ) : (
          <>
            <button type="button" className="btn" onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button type="submit" className="btn p" disabled={!ready || create.isPending}>
              {create.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
              {create.isPending ? t("connectors.connecting") : t("connectors.connect")}
            </button>
          </>
        )}
      </div>
    </form>
  );
}

export function addingWords({ transport }: Pick<AddDraft, "transport">): { title: MessageKey; help: MessageKey } {
  return transport === "http"
    ? { title: "connectors.addUrlTitle", help: "connectors.addUrlHelp" }
    : { title: "connectors.addCommandTitle", help: "connectors.addCommandHelp" };
}

export function AddConnectorDialog({
  draft,
  onClose,
  onAdded,
}: {
  draft: AddDraft;
  onClose: () => void;
  onAdded: (id: string) => void;
}) {
  const { t } = useI18n();
  const { title, help } = addingWords(draft);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="dialog-scrim" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="add-connector-title">
        <h2 className="h2" id="add-connector-title">
          {t(title)}
        </h2>
        <p className="sub2" style={{ margin: "4px 0 14px" }}>
          {t(help)}
        </p>
        <AddConnectorForm draft={draft} onClose={onClose} onAdded={onAdded} />
      </div>
    </div>
  );
}
