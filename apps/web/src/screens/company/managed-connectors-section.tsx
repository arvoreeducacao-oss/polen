import { CaretDownIcon, CircleNotchIcon, PlusIcon } from "@phosphor-icons/react";
import { ArrowClockwiseIcon, KeyIcon, LinkIcon, PlugIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState, type FormEvent } from "react";
import {
  connectorCatalog,
  type AddManagedCompanyConnectorBody,
  type CompanyAudience,
  type CompanyConnectorIdentity,
  type CompanyConnectorWrites,
  type ManagedCompanyConnector,
  type ManagedConnectorPendingTool,
  type ManagedConnectorTool,
  type ManagedConnectorToolKind,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { HelpTip } from "../../components/help-tip.tsx";
import { SelectMenu } from "../../components/select-menu.tsx";
import { EmptyState, ErrorState } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { ConnectorLogo } from "../personalize/connectors/connector-logo.tsx";
import { companyApi, companyKeys } from "./api.ts";
import { AudienceDialog } from "./audience-dialog.tsx";
import { AudiencePicker, audienceIsValid, audienceLabel } from "./audience.tsx";
import { useGroups, useManagedConnectors } from "./queries.ts";
import { Dialog, RowMenu } from "./ui.tsx";
import { TableSkeleton } from "./table-skeleton.tsx";

type Translate = ReturnType<typeof useI18n>["t"];
type Plural = ReturnType<typeof useI18n>["plural"];
type GroupName = { id: string; name: string };

const identityText: Record<CompanyConnectorIdentity, MessageKey> = {
  polen: "company.managed.identity.polen",
  person: "company.managed.identity.person",
  shared: "company.managed.identity.shared",
};

const identityShort: Record<CompanyConnectorIdentity, MessageKey> = {
  polen: "company.managed.identityShort.polen",
  person: "company.managed.identityShort.person",
  shared: "company.managed.identityShort.shared",
};

const identityHelp: Record<CompanyConnectorIdentity, MessageKey> = {
  polen: "company.managed.identityHelp.polen",
  person: "company.managed.identityHelp.person",
  shared: "company.managed.identityHelp.shared",
};

const writesText: Record<CompanyConnectorWrites, MessageKey> = {
  never: "company.allowed.writesNever",
  ask: "company.allowed.writesAsk",
  allowed: "company.allowed.writesAllowed",
};

const failureText: Record<string, MessageKey> = {
  conflict: "company.managed.failed.conflict",
  invalid: "company.managed.failed.invalid",
  forbidden: "company.managed.failed.forbidden",
  unavailable: "company.managed.failed.unavailable",
};

const remoteCatalog = connectorCatalog.filter((entry) => entry.transport === "http" && entry.url);

export function failureKey(error: unknown): MessageKey {
  return (error instanceof ApiError ? failureText[error.code] : undefined) ?? "prefs.saveFailed";
}

export type ToolStanding = ManagedConnectorToolKind | "pending";

function ownValue<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

export function pendingToolsOf(connector: ManagedCompanyConnector): ManagedConnectorPendingTool[] {
  if (connector.identity === "person" || !connector.tools) return [];
  return connector.pendingTools ?? [];
}

export function toolStanding(connector: ManagedCompanyConnector, tool: ManagedConnectorTool): ToolStanding {
  if (connector.pendingTools?.some((item) => item.name === tool.name)) return "pending";
  if (!connector.toolKinds) return tool.readOnly ? "read" : "write";
  return ownValue(connector.toolKinds, tool.name) ?? "pending";
}

export function toolWrites(connector: ManagedCompanyConnector, tool: ManagedConnectorTool): CompanyConnectorWrites {
  if (toolStanding(connector, tool) === "read") return "allowed";
  return ownValue(connector.toolRules, tool.name) ?? "never";
}

const hintText = (tool: ManagedConnectorTool): MessageKey =>
  tool.readOnly
    ? "company.managed.hintReads"
    : tool.destructive
      ? "company.managed.hintDestroys"
      : "company.managed.hintWrites";

export function pendingReason(tool: ManagedConnectorPendingTool, t: Translate): string {
  const hint = t(hintText(tool));
  if (!tool.reviewed) return t("company.managed.reviewNew", { hint });
  return tool.reviewed.kind === "read"
    ? t("company.managed.reviewChangedRead", { hint })
    : t("company.managed.reviewChangedWrite", { hint });
}

export function toolSummary(connector: ManagedCompanyConnector, t: Translate, plural: Plural): [string, string] {
  if (connector.identity === "person")
    return [
      t("company.managed.personTools"),
      t(connector.widgetUrl ? "company.managed.personToolsWidgets" : "company.managed.personToolsHelp"),
    ];
  if (!connector.tools) return [t("company.managed.notListed"), ""];
  const reviewed = connector.tools.filter((tool) => toolStanding(connector, tool) !== "pending");
  const pending = connector.tools.length - reviewed.length;
  const reads = reviewed.filter((tool) => toolStanding(connector, tool) === "read").length;
  const writes = reviewed
    .filter((tool) => toolStanding(connector, tool) === "write")
    .map((tool) => toolWrites(connector, tool));
  const asking = writes.filter((writes) => writes === "ask").length;
  const allowed = writes.filter((writes) => writes === "allowed").length;
  const parts = [
    ...(asking > 0 ? [plural("company.managed.writesAsk", asking)] : []),
    ...(allowed > 0 ? [plural("company.managed.writesAllowed", allowed)] : []),
  ];
  const reviewedLine: [string, string] =
    asking + allowed === 0
      ? [t("company.managed.onlyReads"), plural("company.managed.toolCount", reviewed.length)]
      : [plural("company.managed.reads", reads), parts.join(" · ")];
  if (pending === 0) return reviewedLine;
  return [plural("company.managed.toReview", pending), reviewed.length > 0 ? reviewedLine.join(" · ") : ""];
}

export function IdentityChoices({
  value,
  options,
  onChange,
  disabled = false,
}: {
  value: CompanyConnectorIdentity;
  options: CompanyConnectorIdentity[];
  onChange: (identity: CompanyConnectorIdentity) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="co-identity-options" role="radiogroup" aria-label={t("company.managed.identityTitle")}>
      {options.map((identity) => (
        <label key={identity} className={`co-identity-option${value === identity ? " on" : ""}`}>
          <input
            type="radio"
            name="managed-identity"
            checked={value === identity}
            disabled={disabled}
            onChange={() => onChange(identity)}
          />
          <span className="co-identity-dot" aria-hidden="true" />
          <span className="co-identity-text">
            <span className="co-identity-title">
              {t(identityText[identity])}
              {identity === "polen" ? <span className="tag">{t("company.managed.recommended")}</span> : null}
            </span>
            <span className="faint">{t(identityHelp[identity])}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

export function PendingTools({
  connector,
  onReviewed,
}: {
  connector: ManagedCompanyConnector;
  onReviewed: (next: ManagedCompanyConnector) => void;
}) {
  const { t, plural } = useI18n();
  const headingId = useId();
  const review = useMutation({
    mutationFn: ({ tool, kind }: { tool: string; kind: ManagedConnectorToolKind }) =>
      companyApi.reviewManagedTool(connector.id, tool, kind),
    onSuccess: onReviewed,
  });
  const pending = pendingToolsOf(connector);
  if (pending.length === 0)
    return (
      <p className="faint co-small co-tools-note" data-el="tools-reviewed">
        {t("company.managed.reviewNone")}
      </p>
    );
  return (
    <div className="co-tool-review" role="group" aria-labelledby={headingId} data-el="tools-to-review">
      <div className="co-tool-review-head">
        <WarningCircleIcon size={14} aria-hidden="true" />
        <span id={headingId}>{plural("company.managed.toReview", pending.length)}</span>
      </div>
      <p className="faint co-small co-tool-review-help">{t("company.managed.reviewHelp")}</p>
      {pending.map((tool) => (
        <div key={tool.name} className="co-tool-row">
          <span className="co-two co-grow">
            <span className="mono co-ellipsis">{tool.name}</span>
            <span className="faint co-small">{pendingReason(tool, t)}</span>
          </span>
          <span className="co-tool-review-actions">
            <button
              type="button"
              className="btn sm"
              disabled={review.isPending}
              aria-label={t("company.managed.reviewAsReadFor", { tool: tool.name })}
              onClick={() => review.mutate({ tool: tool.name, kind: "read" })}
            >
              {t("company.managed.reviewAsRead")}
            </button>
            <button
              type="button"
              className="btn sm"
              disabled={review.isPending}
              aria-label={t("company.managed.reviewAsWriteFor", { tool: tool.name })}
              onClick={() => review.mutate({ tool: tool.name, kind: "write" })}
            >
              {t("company.managed.reviewAsWrite")}
            </button>
          </span>
        </div>
      ))}
      {review.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("company.managed.reviewFailed")}
        </div>
      ) : null}
    </div>
  );
}

function ToolsSkeleton() {
  const { t } = useI18n();
  return (
    <div className="co-tools-skeleton" role="status">
      <span className="sr-only">{t("company.managed.listing")}</span>
      {["58%", "44%", "66%"].map((width) => (
        <span key={width} className="co-tool-row" aria-hidden="true">
          <span className="skeleton" style={{ width }} />
        </span>
      ))}
    </div>
  );
}

function ToolList({ connector, onChange }: { connector: ManagedCompanyConnector; onChange: () => void }) {
  const { t } = useI18n();
  const [current, setCurrent] = useState(connector);
  const keep = (next: ManagedCompanyConnector) => {
    setCurrent(next);
    onChange();
  };
  const refresh = useMutation({ mutationFn: () => companyApi.refreshManagedTools(connector.id), onSuccess: keep });
  const rule = useMutation({
    mutationFn: ({ tool, writes }: { tool: string; writes: CompanyConnectorWrites }) =>
      companyApi.setManagedToolRule(connector.id, tool, writes),
    onSuccess: keep,
  });
  const needsListing = current.identity !== "person" && current.tools === null;
  const { mutate: list } = refresh;
  useEffect(() => {
    if (needsListing) list();
  }, [needsListing, list]);

  if (current.identity === "person")
    return <p className="faint co-small co-tools-note">{t("company.managed.personToolsNote")}</p>;

  return (
    <div className="co-tools" data-el="tools">
      <div className="co-tools-head">
        <span className="lbl">{t("company.managed.colTools")}</span>
        <span className="sp" />
        <span className="faint co-small">{t("company.managed.writesStartNever")}</span>
        <button
          type="button"
          className="ib"
          aria-label={t("company.managed.refresh")}
          title={t("company.managed.refresh")}
          disabled={refresh.isPending}
          onClick={() => refresh.mutate()}
        >
          {refresh.isPending ? <CircleNotchIcon size={14} className="spin" /> : <ArrowClockwiseIcon size={14} />}
        </button>
      </div>
      {refresh.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("company.managed.toolsFailed")}
        </div>
      ) : null}
      {current.tools === null ? (
        refresh.isError ? null : (
          <ToolsSkeleton />
        )
      ) : current.tools.length === 0 ? (
        <p className="faint co-small">{t("company.managed.noTools")}</p>
      ) : (
        <>
          <PendingTools connector={current} onReviewed={keep} />
          {current.tools
            .filter((tool) => toolStanding(current, tool) !== "pending")
            .map((tool) => (
              <div key={tool.name} className="co-tool-row">
                <span className="co-two co-grow">
                  <span className="mono co-ellipsis">{tool.name}</span>
                  {tool.title ? <span className="faint co-small">{tool.title}</span> : null}
                </span>
                {toolStanding(current, tool) === "read" ? (
                  <span className="tag">{t("company.managed.readsOnly")}</span>
                ) : (
                  <SelectMenu<CompanyConnectorWrites>
                    className="btn sm co-picker co-tool-writes"
                    label={t("company.managed.toolWritesFor", { tool: tool.name })}
                    value={toolWrites(current, tool)}
                    disabled={rule.isPending}
                    groups={[
                      {
                        options: (Object.keys(writesText) as CompanyConnectorWrites[]).map((writes) => ({
                          value: writes,
                          label: t(writesText[writes]),
                        })),
                      },
                    ]}
                    onChange={(writes) => rule.mutate({ tool: tool.name, writes })}
                  />
                )}
              </div>
            ))}
        </>
      )}
      {rule.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("prefs.saveFailed")}
        </div>
      ) : null}
    </div>
  );
}

function ToolsDialog({
  connector,
  onClose,
  onChange,
}: {
  connector: ManagedCompanyConnector;
  onClose: () => void;
  onChange: () => void;
}) {
  const { t } = useI18n();
  return (
    <Dialog labelledBy="company-managed-tools" onClose={onClose}>
      <h2 className="h2" id="company-managed-tools">
        {t("company.managed.toolsTitle", { name: connector.name })}
      </h2>
      <div className="co-dialog-body">
        <ToolList connector={connector} onChange={onChange} />
      </div>
      <div className="dialog-actions">
        <span className="sp" />
        <button type="button" className="btn p" onClick={onClose}>
          {t("common.done")}
        </button>
      </div>
    </Dialog>
  );
}

function TextDialog({
  title,
  label,
  initial,
  secret = false,
  address = false,
  help = secret ? "company.managed.secretHelp" : undefined,
  onClose,
  onSave,
}: {
  title: string;
  label: string;
  initial: string;
  secret?: boolean;
  address?: boolean;
  help?: MessageKey;
  onClose: () => void;
  onSave: (value: string) => Promise<unknown>;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState(initial);
  const save = useMutation({ mutationFn: () => onSave(value.trim()), onSuccess: onClose });
  const ready = value.trim() !== "" || (address && initial !== "");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready) save.mutate();
  };
  return (
    <Dialog labelledBy="company-managed-text" onClose={onClose}>
      <h2 className="h2" id="company-managed-text">
        {title}
      </h2>
      <form onSubmit={submit}>
        <label className="co-label">
          <span className="lbl">{label}</span>
          <span className={`field${secret || address ? " mono" : ""}`}>
            {secret ? <KeyIcon size={14} className="muted" /> : null}
            <input
              type={secret ? "password" : address ? "url" : "text"}
              autoComplete="off"
              spellCheck={false}
              maxLength={secret || address ? undefined : 60}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </span>
          {help ? <span className="help">{t(help)}</span> : null}
        </label>
        {save.isError ? (
          <div className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {t(failureKey(save.error))}
          </div>
        ) : null}
        <div className="dialog-actions">
          <span className="faint co-grow co-small">{t("company.addKey.audit")}</span>
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={!ready || save.isPending}>
            {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {t("common.save")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function OAuthClientFields({
  clientId,
  clientSecret,
  disabled,
  titled = true,
  onClientId,
  onClientSecret,
}: {
  clientId: string;
  clientSecret: string;
  disabled?: boolean;
  titled?: boolean;
  onClientId: (value: string) => void;
  onClientSecret: (value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <fieldset className="co-label managed-oauth-client">
      {titled ? (
        <legend className="lbl">{t("company.managed.oauthClient")}</legend>
      ) : (
        <legend className="sr-only">{t("company.managed.oauthClient")}</legend>
      )}
      <label className="co-label">
        <span className="lbl">{t("company.managed.oauthClientId")}</span>
        <input
          className="field mono"
          autoComplete="off"
          spellCheck={false}
          maxLength={200}
          value={clientId}
          disabled={disabled}
          onChange={(event) => onClientId(event.target.value)}
        />
      </label>
      <label className="co-label">
        <span className="lbl">{t("company.managed.oauthClientSecret")}</span>
        <span className="field mono">
          <KeyIcon size={14} className="muted" />
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            maxLength={500}
            value={clientSecret}
            disabled={disabled}
            onChange={(event) => onClientSecret(event.target.value)}
          />
        </span>
      </label>
      <span className="help">{t("company.managed.oauthClientHelp")}</span>
    </fieldset>
  );
}

export type CompanyOAuthClientSource = { id: string; name: string; url: string | null };

const genericSecondLevels = new Set(["com", "net", "org", "gov", "edu", "co", "ac"]);

function siteOf(url: string | null | undefined): string | null {
  if (!url || !URL.canParse(url)) return null;
  const labels = new URL(url).hostname.split(".");
  const country = labels.length > 2 && labels.at(-1)?.length === 2 && genericSecondLevels.has(labels.at(-2) ?? "");
  return labels.slice(country ? -3 : -2).join(".");
}

export function oauthClientSources(connectors: readonly ManagedCompanyConnector[]): CompanyOAuthClientSource[] {
  const seen = new Set<string>();
  const sources: CompanyOAuthClientSource[] = [];
  for (const connector of [...connectors].sort((left, right) => left.addedAt.localeCompare(right.addedAt))) {
    const clientId = connector.identity === "person" ? connector.oauthClientId : null;
    if (!clientId || seen.has(clientId)) continue;
    seen.add(clientId);
    sources.push({ id: connector.id, name: connector.name, url: connector.url });
  }
  return sources;
}

export function sameSiteClient(
  clients: readonly CompanyOAuthClientSource[],
  url: string | null | undefined,
): CompanyOAuthClientSource | null {
  const site = siteOf(url);
  return site ? (clients.find((client) => siteOf(client.url) === site) ?? null) : null;
}

export function OAuthClientReuse({
  clients,
  value,
  disabled,
  onChange,
}: {
  clients: readonly CompanyOAuthClientSource[];
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  const options = [...clients.map((client) => client.id), newOAuthClient];
  return (
    <div className="co-identity-options" role="radiogroup" aria-label={t("company.managed.oauthClient")}>
      {options.map((option) => {
        const client = clients.find((item) => item.id === option);
        return (
          <label key={option} className={`co-identity-option${value === option ? " on" : ""}`}>
            <input
              type="radio"
              name="managed-oauth-client"
              checked={value === option}
              disabled={disabled}
              onChange={() => onChange(option)}
            />
            <span className="co-identity-dot" aria-hidden="true" />
            <span className="co-identity-text">
              <span className="co-identity-title">
                {client ? t("company.managed.oauthReuse", { name: client.name }) : t("company.managed.oauthNew")}
              </span>
              <span className="faint">
                {client ? t("company.managed.oauthReuseHelp") : t("company.managed.oauthNewHelp")}
              </span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

const newOAuthClient = "new";

export function oauthClientOf(
  clientId: string,
  clientSecret: string,
): { clientId: string; clientSecret: string } | null {
  const id = clientId.trim();
  const secret = clientSecret.trim();
  return id && secret ? { clientId: id, clientSecret: secret } : null;
}

function OAuthClientDialog({
  name,
  onClose,
  onSave,
}: {
  name: string;
  onClose: () => void;
  onSave: (client: { clientId: string; clientSecret: string }) => Promise<unknown>;
}) {
  const { t } = useI18n();
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const client = oauthClientOf(clientId, clientSecret);
  const save = useMutation({
    mutationFn: () => (client ? onSave(client) : Promise.resolve()),
    onSuccess: onClose,
  });
  return (
    <Dialog labelledBy="company-managed-oauth" onClose={onClose}>
      <h2 className="h2" id="company-managed-oauth">
        {t("company.managed.oauthClientTitle", { name })}
      </h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (client) save.mutate();
        }}
      >
        <OAuthClientFields
          clientId={clientId}
          clientSecret={clientSecret}
          onClientId={setClientId}
          onClientSecret={setClientSecret}
        />
        {save.isError ? (
          <div className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {t(failureKey(save.error))}
          </div>
        ) : null}
        <div className="dialog-actions">
          <span className="faint co-grow co-small">{t("company.addKey.audit")}</span>
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={!client || save.isPending}>
            {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {t("common.save")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

type Source = "address" | "catalog";

export function AddManagedDialog({
  taken,
  clients = [],
  onClose,
  onChange,
}: {
  taken: string[];
  clients?: readonly CompanyOAuthClientSource[];
  onClose: () => void;
  onChange: () => void;
}) {
  const { t } = useI18n();
  const groups = useGroups();
  const free = remoteCatalog.filter((entry) => !taken.includes(entry.id));
  const [source, setSource] = useState<Source>("address");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [catalogId, setCatalogId] = useState(free[0]?.id ?? "");
  const [audience, setAudience] = useState<CompanyAudience>({ everyone: true });
  const [identity, setIdentity] = useState<CompanyConnectorIdentity>("polen");
  const [audienceClaim, setAudienceClaim] = useState("");
  const [secret, setSecret] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [clientChoice, setClientChoice] = useState<string | null>(null);
  const [added, setAdded] = useState<ManagedCompanyConnector | null>(null);
  const identities: CompanyConnectorIdentity[] =
    source === "address" ? ["polen", "person", "shared"] : ["person", "shared"];
  const chosenIdentity = identities.includes(identity) ? identity : "person";
  const targetUrl = source === "catalog" ? remoteCatalog.find((entry) => entry.id === catalogId)?.url : url.trim();
  const chosenClient =
    clients.length === 0 ? newOAuthClient : (clientChoice ?? sameSiteClient(clients, targetUrl)?.id ?? newOAuthClient);
  const reusing = chosenIdentity === "person" && chosenClient !== newOAuthClient;
  const typedClient = chosenIdentity === "person" && !reusing ? oauthClientOf(clientId, clientSecret) : null;
  const oauthClient = reusing ? { sameAs: chosenClient } : typedClient;
  const oauthIncomplete =
    chosenIdentity === "person" && !reusing && !typedClient && (clientId.trim() || clientSecret.trim());

  const body = (): AddManagedCompanyConnectorBody =>
    source === "catalog"
      ? {
          source: "catalog",
          catalogId,
          audience,
          identity: chosenIdentity === "shared" ? "shared" : "person",
          ...(chosenIdentity === "shared" ? { secret: secret.trim() } : {}),
          ...(oauthClient ? { oauthClient } : {}),
        }
      : {
          source: "url",
          name: name.trim(),
          url: url.trim(),
          audience,
          identity: chosenIdentity,
          ...(chosenIdentity === "polen" && audienceClaim.trim() ? { audienceClaim: audienceClaim.trim() } : {}),
          ...(chosenIdentity === "shared" ? { secret: secret.trim() } : {}),
          ...(oauthClient ? { oauthClient } : {}),
        };

  const save = useMutation({
    mutationFn: () => companyApi.addManagedConnector(body()),
    onSuccess: (connector) => {
      onChange();
      if (connector.identity === "person") onClose();
      else setAdded(connector);
    },
  });

  const ready =
    audienceIsValid(audience) &&
    (chosenIdentity !== "shared" || secret.trim().length > 0) &&
    !oauthIncomplete &&
    (source === "catalog" ? Boolean(catalogId) : name.trim().length > 0 && /^https?:\/\/\S+$/.test(url.trim()));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready && !added) save.mutate();
  };
  const locked = added !== null || save.isPending;

  return (
    <Dialog labelledBy="company-managed-add" onClose={onClose}>
      <h2 className="h2" id="company-managed-add">
        {t("company.managed.addTitle")}
      </h2>
      <p className="faint co-small co-managed-intro">
        {source === "address" ? t("company.managed.addressIntro") : t("company.managed.catalogIntro")}
      </p>
      <form onSubmit={submit}>
        <div className="seg co-managed-source" role="radiogroup" aria-label={t("company.managed.addTitle")}>
          {(["address", "catalog"] as Source[]).map((item) => (
            <button
              key={item}
              type="button"
              role="radio"
              aria-checked={source === item}
              className={source === item ? "on" : ""}
              disabled={locked}
              onClick={() => {
                setSource(item);
                save.reset();
              }}
            >
              {item === "address" ? t("company.managed.modeAddress") : t("company.managed.modeCatalog")}
            </button>
          ))}
        </div>
        {source === "address" ? (
          <div className="co-managed-pair">
            <label className="co-label">
              <span className="lbl">{t("company.managed.name")}</span>
              <input
                className="field"
                value={name}
                maxLength={60}
                disabled={locked}
                placeholder={t("company.managed.namePlaceholder")}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="co-label">
              <span className="lbl">{t("company.managed.address")}</span>
              <span className="field mono">
                <LinkIcon size={14} className="muted" />
                <input
                  value={url}
                  inputMode="url"
                  spellCheck={false}
                  disabled={locked}
                  placeholder="https://tools.northwind.example/mcp"
                  onChange={(event) => setUrl(event.target.value)}
                />
              </span>
            </label>
          </div>
        ) : (
          <div className="co-label">
            <span className="lbl">{t("company.managed.app")}</span>
            {free.length === 0 ? (
              <span className="help">{t("company.managed.appNone")}</span>
            ) : (
              <SelectMenu<string>
                label={t("company.managed.app")}
                value={catalogId}
                disabled={locked}
                groups={[
                  {
                    options: remoteCatalog.map((entry) => ({
                      value: entry.id,
                      label: taken.includes(entry.id) ? `${entry.name} · ${t("company.managed.appTaken")}` : entry.name,
                      icon: <ConnectorLogo name={entry.name} catalogId={entry.id} url={entry.url} />,
                      disabled: taken.includes(entry.id),
                    })),
                  },
                ]}
                onChange={setCatalogId}
              />
            )}
          </div>
        )}
        <div className="co-label">
          <span className="lbl">{t("company.managed.who")}</span>
          <AudiencePicker value={audience} groups={groups.data ?? []} onChange={setAudience} />
        </div>
        <div className="co-label" data-el="identity">
          <span className="lbl">{t("company.managed.identityTitle")}</span>
          <IdentityChoices
            value={chosenIdentity}
            options={identities}
            disabled={locked}
            onChange={(next) => {
              setIdentity(next);
              save.reset();
            }}
          />
        </div>
        {chosenIdentity === "polen" && source === "address" ? (
          <label className="co-label">
            <span className="lbl">{t("company.managed.audienceClaim")}</span>
            <input
              className="field mono"
              value={audienceClaim}
              spellCheck={false}
              disabled={locked}
              placeholder={url.trim() || "https://tools.northwind.example/mcp"}
              onChange={(event) => setAudienceClaim(event.target.value)}
            />
            <span className="help">{t("company.managed.audienceClaimHelp")}</span>
          </label>
        ) : null}
        {chosenIdentity === "shared" ? (
          <label className="co-label">
            <span className="lbl">{t("company.managed.secret")}</span>
            <span className="field mono">
              <KeyIcon size={14} className="muted" />
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={secret}
                disabled={locked}
                onChange={(event) => setSecret(event.target.value)}
              />
            </span>
            <span className="help">{t("company.managed.secretHelp")}</span>
          </label>
        ) : null}
        {chosenIdentity === "person" && clients.length > 0 ? (
          <div className="co-label" data-el="oauth-client-source">
            <span className="lbl">{t("company.managed.oauthClient")}</span>
            <OAuthClientReuse
              clients={clients}
              value={chosenClient}
              disabled={locked}
              onChange={(next) => {
                setClientChoice(next);
                save.reset();
              }}
            />
          </div>
        ) : null}
        {chosenIdentity === "person" && !reusing ? (
          <OAuthClientFields
            clientId={clientId}
            clientSecret={clientSecret}
            disabled={locked}
            titled={clients.length === 0}
            onClientId={setClientId}
            onClientSecret={setClientSecret}
          />
        ) : null}
        {added ? <ToolList connector={added} onChange={onChange} /> : null}
        {save.isError ? (
          <div className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {t(failureKey(save.error))}
          </div>
        ) : null}
        <div className="dialog-actions">
          <span className="faint co-grow co-small">{t("company.addKey.audit")}</span>
          {added ? (
            <button type="button" className="btn p" onClick={onClose}>
              {t("common.done")}
            </button>
          ) : (
            <>
              <button type="button" className="btn" onClick={onClose}>
                {t("common.cancel")}
              </button>
              <button type="submit" className="btn p" disabled={!ready || save.isPending}>
                {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
                {t("company.managed.addButton")}
              </button>
            </>
          )}
        </div>
      </form>
    </Dialog>
  );
}

type RowDialog = "audience" | "tools" | "rename" | "secret" | "oauth" | "widgets" | null;

export function ManagedRow({ connector, groups }: { connector: ManagedCompanyConnector; groups: GroupName[] }) {
  const { t, plural } = useI18n();
  const client = useQueryClient();
  const [dialog, setDialog] = useState<RowDialog>(null);
  const refresh = () => void client.invalidateQueries({ queryKey: companyKeys.managedConnectors });
  const update = useMutation({
    mutationFn: (body: {
      audience?: CompanyAudience;
      name?: string;
      secret?: string;
      oauthClient?: { clientId: string; clientSecret: string } | null;
      widgetUrl?: string | null;
    }) => companyApi.updateManagedConnector(connector.id, body),
    onSettled: refresh,
  });
  const remove = useMutation({ mutationFn: () => companyApi.removeManagedConnector(connector.id), onSettled: refresh });
  const agentCount = connector.agentIds?.length ?? 0;
  const servesNoPeople = !connector.audience.everyone && connector.audience.groupIds.length === 0;
  const who =
    servesNoPeople && agentCount > 0
      ? plural("company.audience.onlyAgents", agentCount)
      : audienceLabel(connector.audience, groups, {
          everyone: t("company.audience.everyone"),
          nobody: t("company.audience.nobody"),
        });
  const [toolsLine, toolsDetail] = toolSummary(connector, t, plural);
  const toReview = pendingToolsOf(connector).length;
  const detail = connector.catalogId ? t("company.managed.fromCatalog") : connector.url;
  return (
    <div className="co-row managed-grid" role="row" data-el={`managed-${connector.id}`}>
      <span className="co-who" role="cell">
        <span className="co-logo">
          <ConnectorLogo name={connector.name} catalogId={connector.catalogId} url={connector.url} size={15} />
        </span>
        <span className="co-two">
          {connector.name}
          {detail ? (
            <span className={connector.catalogId ? undefined : "co-ellipsis mono"} title={connector.url ?? undefined}>
              {detail}
            </span>
          ) : null}
        </span>
        {toReview > 0 ? (
          <span className="tag warn co-review-tag" data-el="tools-to-review-count">
            {plural("company.managed.toReview", toReview)}
          </span>
        ) : null}
      </span>
      <span role="cell">
        <button
          className="btn sm co-picker"
          onClick={() => setDialog("audience")}
          aria-label={t("company.managed.whoFor", { name: connector.name, who })}
        >
          <span className="co-ellipsis">{who}</span>
          <CaretDownIcon size={11} />
        </button>
      </span>
      <span className="co-two co-managed-cell" role="cell">
        {t(identityText[connector.identity])}
        <span className="co-ellipsis">
          {connector.identity === "person" && connector.oauthClientId
            ? t("company.managed.oauthClientSet")
            : t(identityShort[connector.identity])}
        </span>
      </span>
      <span className="co-two co-managed-cell" role="cell">
        {toolsLine}
        {toolsDetail ? <span className="co-ellipsis">{toolsDetail}</span> : null}
      </span>
      <RowMenu
        label={t("company.allowed.moreFor", { name: connector.name })}
        busy={remove.isPending || update.isPending}
        actions={[
          { label: t("company.managed.menuTools"), onSelect: () => setDialog("tools") },
          { label: t("company.managed.menuRename"), onSelect: () => setDialog("rename") },
          ...(connector.identity === "shared"
            ? [{ label: t("company.managed.menuSecret"), onSelect: () => setDialog("secret") }]
            : []),
          ...(connector.identity === "person"
            ? [{ label: t("company.managed.menuOAuthClient"), onSelect: () => setDialog("oauth") }]
            : []),
          ...(connector.identity === "person" && connector.oauthClientId
            ? [
                {
                  label: t("company.managed.menuOAuthClientRemove"),
                  onSelect: () => update.mutate({ oauthClient: null }),
                },
              ]
            : []),
          ...(connector.identity === "person"
            ? [{ label: t("company.managed.menuWidgets"), onSelect: () => setDialog("widgets") }]
            : []),
          {
            label: t("company.managed.menuRemove"),
            confirm: t("company.managed.removeConfirm", { name: connector.name }),
            danger: true,
            onSelect: () => remove.mutate(),
          },
        ]}
      />
      {dialog === "audience" ? (
        <AudienceDialog
          title={t("company.managed.whoTitle", { name: connector.name })}
          value={connector.audience}
          onClose={() => setDialog(null)}
          onSave={(audience) => update.mutateAsync({ audience })}
        />
      ) : null}
      {dialog === "tools" ? (
        <ToolsDialog connector={connector} onClose={() => setDialog(null)} onChange={refresh} />
      ) : null}
      {dialog === "rename" ? (
        <TextDialog
          title={t("company.managed.renameTitle", { name: connector.name })}
          label={t("company.managed.name")}
          initial={connector.name}
          onClose={() => setDialog(null)}
          onSave={(name) => update.mutateAsync({ name })}
        />
      ) : null}
      {dialog === "oauth" ? (
        <OAuthClientDialog
          name={connector.name}
          onClose={() => setDialog(null)}
          onSave={(oauthClient) => update.mutateAsync({ oauthClient })}
        />
      ) : null}
      {dialog === "widgets" ? (
        <TextDialog
          title={t("company.managed.widgetsTitle", { name: connector.name })}
          label={t("company.managed.widgetsAddress")}
          help="company.managed.widgetsHelp"
          initial={connector.widgetUrl ?? ""}
          address
          onClose={() => setDialog(null)}
          onSave={(widgetUrl) => update.mutateAsync({ widgetUrl: widgetUrl || null })}
        />
      ) : null}
      {dialog === "secret" ? (
        <TextDialog
          title={t("company.managed.secretTitle", { name: connector.name })}
          label={t("company.managed.secret")}
          initial=""
          secret
          onClose={() => setDialog(null)}
          onSave={(secret) => update.mutateAsync({ secret })}
        />
      ) : null}
    </div>
  );
}

export function ManagedConnectorsTable({
  connectors,
  groups,
}: {
  connectors: ManagedCompanyConnector[];
  groups: GroupName[];
}) {
  const { t } = useI18n();
  return (
    <div className="card co-table" role="table">
      <div className="co-row co-head managed-grid" role="row">
        <span role="columnheader">{t("company.managed.colConnector")}</span>
        <span role="columnheader">{t("company.managed.colWho")}</span>
        <span role="columnheader">{t("company.managed.colIdentity")}</span>
        <span role="columnheader">{t("company.managed.colTools")}</span>
        <span role="columnheader">
          <span className="sr-only">{t("company.models.colActions")}</span>
        </span>
      </div>
      {connectors.map((connector) => (
        <ManagedRow key={connector.id} connector={connector} groups={groups} />
      ))}
    </div>
  );
}

export function ManagedConnectorsSection() {
  const { t } = useI18n();
  const client = useQueryClient();
  const managed = useManagedConnectors();
  const groups = useGroups();
  const [adding, setAdding] = useState(false);
  const refresh = () => {
    void client.invalidateQueries({ queryKey: companyKeys.managedConnectors });
    void client.invalidateQueries({ queryKey: companyKeys.connectors });
  };
  const taken = (managed.data ?? []).flatMap((connector) => (connector.catalogId ? [connector.catalogId] : []));
  return (
    <section className="co-managed" aria-labelledby="co-managed-title" data-el="company-connectors">
      <div className="co-section-head">
        <h2 className="h2" id="co-managed-title">
          {t("company.managed.title")}
        </h2>
        <HelpTip label={t("common.helpAbout", { topic: t("company.managed.title") })}>
          <p>{t("company.managed.help")}</p>
        </HelpTip>
        <span className="sp" />
        <button className="btn sm" onClick={() => setAdding(true)} data-el="add-company-connector">
          <PlusIcon size={14} />
          {t("company.managed.add")}
        </button>
      </div>
      <p className="faint co-small co-managed-intro">{t("company.managed.intro")}</p>
      {managed.isLoading ? (
        <TableSkeleton grid="managed-grid" columns={5} lead="logo" actions />
      ) : managed.error || !managed.data ? (
        <ErrorState error={managed.error} onRetry={() => void managed.refetch()} />
      ) : managed.data.length === 0 ? (
        <EmptyState icon={<PlugIcon size={24} />} title={t("company.managed.empty")}>
          <p className="faint co-small">{t("company.managed.emptyHelp")}</p>
        </EmptyState>
      ) : (
        <ManagedConnectorsTable connectors={managed.data} groups={groups.data ?? []} />
      )}
      {adding ? (
        <AddManagedDialog
          taken={taken}
          clients={oauthClientSources(managed.data ?? [])}
          onClose={() => setAdding(false)}
          onChange={refresh}
        />
      ) : null}
    </section>
  );
}
