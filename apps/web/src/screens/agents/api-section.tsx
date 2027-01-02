import { CircleNotchIcon, PlusIcon } from "@phosphor-icons/react";
import { CheckCircleIcon, KeyIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useId, useState, type FormEvent } from "react";
import { AgentWebhookEvent, AgentWebhookFormat, PutAgentWebhookBody, type AgentApiKey } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ErrorState } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { Dialog, RowMenu } from "../company/ui.tsx";
import {
  useApiKeys,
  useCreateApiKey,
  usePutWebhook,
  useRemoveWebhook,
  useRevokeApiKey,
  useTestWebhook,
  useWebhook,
} from "./api.ts";
import { sinceText, webhookDelivered, type AgentView } from "./model.ts";
import { CopyField, SaveFailed, SectionHead } from "./parts.tsx";

const webhookEvents = AgentWebhookEvent.options;

const eventLabels: Record<AgentWebhookEvent, MessageKey> = {
  "answer.done": "agents.webhook.event.answer.done",
  "answer.failed": "agents.webhook.event.answer.failed",
};

const webhookFormats = AgentWebhookFormat.options;

const formatLabels: Record<AgentWebhookFormat, MessageKey> = {
  standard: "agents.webhook.format.standard",
  polen: "agents.webhook.format.polen",
};

function apiBaseUrl(): string {
  return `${window.location.origin}/gateway/org/v1`;
}

function CreateKeyDialog({ agent, onClose }: { agent: AgentView; onClose: () => void }) {
  const { t } = useI18n();
  const titleId = useId();
  const create = useCreateApiKey(agent.id);
  const [name, setName] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() && !create.isPending) create.mutate(name.trim());
  };
  const created = create.data;
  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 className="h2" id={titleId}>
        {created ? t("agents.keys.createdTitle") : t("agents.keys.createTitle", { name: agent.name })}
      </h2>
      {created ? (
        <>
          <p className="sub2 co-dialog-sub">{t("agents.keys.createdHelp")}</p>
          <CopyField value={created.token} copyLabel={t("agents.keys.copyKey")} />
          <div className="dialog-actions">
            <span className="sp" />
            <button className="btn p" onClick={onClose}>
              {t("common.done")}
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={submit}>
          <label className="co-label">
            <span className="lbl">{t("agents.keys.name")}</span>
            <input
              className="field"
              value={name}
              maxLength={80}
              autoFocus
              placeholder={t("agents.keys.namePlaceholder")}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {create.isError ? <SaveFailed text={t("prefs.saveFailed")} /> : null}
          <div className="dialog-actions">
            <span className="sp" />
            <button type="button" className="btn" onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button type="submit" className="btn p" disabled={!name.trim() || create.isPending}>
              {create.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
              {t("agents.keys.create")}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function KeyLine({ agent, apiKey }: { agent: AgentView; apiKey: AgentApiKey }) {
  const { t, locale } = useI18n();
  const revoke = useRevokeApiKey(agent.id);
  return (
    <div className="ag-key">
      <KeyIcon size={15} className="faint" aria-hidden="true" />
      <span className="ag-line-text">
        <span className="ag-line-title">{apiKey.name}</span>
        <span className="ag-line-sub">
          <span className="mono">{apiKey.prefix}…</span> ·{" "}
          {apiKey.lastUsedAt
            ? t("agents.keys.used", { when: sinceText(apiKey.lastUsedAt, Date.now(), locale, t("time.justNow")) })
            : t("agents.keys.neverUsed")}
          {revoke.isError ? (
            <>
              {" "}
              <SaveFailed text={t("prefs.saveFailed")} />
            </>
          ) : null}
        </span>
      </span>
      <RowMenu
        label={t("agents.keys.menu", { name: apiKey.name })}
        busy={revoke.isPending}
        actions={[
          {
            label: t("agents.keys.revoke"),
            confirm: t("agents.keys.revokeConfirm"),
            danger: true,
            onSelect: () => revoke.mutate(apiKey.id),
          },
        ]}
      />
    </div>
  );
}

function ApiCard({ agent, canEdit }: { agent: AgentView; canEdit: boolean }) {
  const { t, plural } = useI18n();
  const keys = useApiKeys(agent.id, canEdit);
  const [creating, setCreating] = useState(false);
  const count = canEdit && keys.data ? keys.data.length : agent.places.api.keys;
  let list;
  if (!canEdit) list = null;
  else if (keys.isLoading)
    list = (
      <div className="ag-key" aria-hidden="true">
        <span className="skeleton" style={{ width: 160, height: 14 }} />
      </div>
    );
  else if (keys.error) list = <ErrorState error={keys.error} onRetry={() => void keys.refetch()} />;
  else if (keys.data?.length === 0) list = <p className="faint co-small ag-empty-help">{t("agents.keys.empty")}</p>;
  else list = keys.data?.map((apiKey) => <KeyLine key={apiKey.id} agent={agent} apiKey={apiKey} />);
  return (
    <div className="ag-api" data-el="api-in">
      <div className="ag-api-head">
        <span className="ag-line-title">{t("agents.keys.api")}</span>
        <span className="sp" />
        <span className="ag-ok-ink ag-api-chip">
          <KeyIcon size={13} aria-hidden="true" />
          {plural("agents.keys.count", count)}
        </span>
      </div>
      <div className="ag-line-sub">{t("agents.keys.apiHelp")}</div>
      <div className="lbl ag-api-label">{t("agents.keys.endpoint")}</div>
      <CopyField value={apiBaseUrl()} copyLabel={t("common.copy")} />
      <div className="lbl ag-api-label">{t("agents.keys.model")}</div>
      <CopyField value={agent.slug} copyLabel={t("common.copy")} />
      <p className="faint co-small ag-empty-help">{t("agents.keys.openaiHelp", { baseUrl: apiBaseUrl() })}</p>
      {list}
      {canEdit ? (
        <button className="btn sm ag-api-action" onClick={() => setCreating(true)}>
          <PlusIcon size={14} />
          {t("agents.keys.create")}
        </button>
      ) : null}
      {creating ? <CreateKeyDialog agent={agent} onClose={() => setCreating(false)} /> : null}
    </div>
  );
}

function WebhookDialog({ agent, onClose }: { agent: AgentView; onClose: () => void }) {
  const { t } = useI18n();
  const titleId = useId();
  const configured = agent.places.webhook !== null;
  const current = useWebhook(agent.id, configured);
  const loading = configured && current.isLoading;
  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 className="h2" id={titleId}>
        {t("agents.webhook.formTitle", { name: agent.name })}
      </h2>
      {loading ? (
        <span
          className="skeleton"
          style={{ width: "100%", height: 90 }}
          role="status"
          aria-label={t("common.loading")}
        />
      ) : configured && current.error ? (
        <p className="help err" role="alert">
          {t("common.somethingWrong")}{" "}
          <button className="btn sm" onClick={() => void current.refetch()}>
            {t("common.retry")}
          </button>
        </p>
      ) : (
        <WebhookForm
          agent={agent}
          initialUrl={current.data?.url ?? agent.places.webhook?.url ?? ""}
          initialEvents={current.data?.events ?? [...webhookEvents]}
          initialFormat={current.data?.format ?? "standard"}
          onClose={onClose}
        />
      )}
    </Dialog>
  );
}

function WebhookForm({
  agent,
  initialUrl,
  initialEvents,
  initialFormat,
  onClose,
}: {
  agent: AgentView;
  initialUrl: string;
  initialEvents: AgentWebhookEvent[];
  initialFormat: AgentWebhookFormat;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const save = usePutWebhook(agent.id);
  const [url, setUrl] = useState(initialUrl);
  const [events, setEvents] = useState<AgentWebhookEvent[]>(initialEvents);
  const [format, setFormat] = useState<AgentWebhookFormat>(initialFormat);
  const parsed = PutAgentWebhookBody.safeParse({ url: url.trim(), events, format });
  const toggle = (event: AgentWebhookEvent) =>
    setEvents((current) => (current.includes(event) ? current.filter((item) => item !== event) : [...current, event]));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (parsed.success && !save.isPending) save.mutate(parsed.data);
  };
  const saved = save.data;
  return (
    <>
      <p className="sub2 co-dialog-sub">{saved ? t("agents.webhook.secretHelp") : t("agents.webhook.formHelp")}</p>
      {saved ? (
        <>
          <div className="co-label">
            <span className="lbl">{t("agents.webhook.secretTitle")}</span>
            <CopyField value={saved.secret} copyLabel={t("agents.webhook.copySecret")} />
          </div>
          <div className="dialog-actions">
            <span className="sp" />
            <button className="btn p" onClick={onClose}>
              {t("common.done")}
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={submit}>
          <label className="co-label">
            <span className="lbl">{t("agents.webhook.url")}</span>
            <input
              className="field mono"
              value={url}
              inputMode="url"
              spellCheck={false}
              autoFocus
              placeholder="https://hooks.northwind.example.com/agent"
              onChange={(event) => setUrl(event.target.value)}
            />
            <span className="help">{t("agents.webhook.urlHelp")}</span>
          </label>
          <fieldset className="co-label ag-events">
            <legend className="lbl">{t("agents.webhook.events")}</legend>
            <div className="co-group-picks">
              {webhookEvents.map((event) => (
                <label key={event} className={`chip${events.includes(event) ? " s" : ""}`}>
                  <input type="checkbox" checked={events.includes(event)} onChange={() => toggle(event)} />
                  {t(eventLabels[event])}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="co-label ag-events">
            <legend className="lbl">{t("agents.webhook.format")}</legend>
            <div className="co-group-picks">
              {webhookFormats.map((option) => (
                <label key={option} className={`chip${format === option ? " s" : ""}`}>
                  <input
                    type="radio"
                    name="webhook-format"
                    checked={format === option}
                    onChange={() => setFormat(option)}
                  />
                  {t(formatLabels[option])}
                </label>
              ))}
            </div>
            <span className="help">{t("agents.webhook.formatHelp")}</span>
          </fieldset>
          {save.isError ? (
            <p className="help err" role="alert">
              <WarningCircleIcon size={14} />
              {save.error instanceof ApiError && save.error.code === "invalid"
                ? t("agents.webhook.invalid")
                : t("prefs.saveFailed")}
            </p>
          ) : null}
          <div className="dialog-actions">
            <span className="sp" />
            <button type="button" className="btn" onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button type="submit" className="btn p" disabled={!parsed.success || save.isPending}>
              {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
              {t("agents.webhook.confirm")}
            </button>
          </div>
        </form>
      )}
    </>
  );
}

function WebhookCard({ agent, canEdit }: { agent: AgentView; canEdit: boolean }) {
  const { t, locale } = useI18n();
  const webhook = agent.places.webhook;
  const test = useTestWebhook(agent.id);
  const remove = useRemoveWebhook(agent.id);
  const [editing, setEditing] = useState(false);
  const delivered = webhook ? webhookDelivered(webhook.lastStatus) : false;
  const when = webhook?.lastDeliveryAt ? sinceText(webhook.lastDeliveryAt, Date.now(), locale, t("time.justNow")) : "";
  const status = !webhook
    ? t("agents.webhook.none")
    : !webhook.lastDeliveryAt
      ? t("agents.webhook.noDelivery")
      : delivered
        ? t("agents.webhook.delivered", { when })
        : t("agents.webhook.failed", { when, status: webhook.lastStatus ?? "" });
  return (
    <div className="ag-api" data-el="api-webhook">
      <div className="ag-api-head">
        <span className="ag-line-title">{t("agents.webhook.title")}</span>
        <span className="sp" />
        <span className={`ag-api-chip ${webhook?.lastDeliveryAt ? (delivered ? "ag-ok-ink" : "ag-err-ink") : "faint"}`}>
          {webhook?.lastDeliveryAt ? (
            delivered ? (
              <CheckCircleIcon size={13} aria-hidden="true" />
            ) : (
              <WarningCircleIcon size={13} aria-hidden="true" />
            )
          ) : null}
          {status}
        </span>
      </div>
      <div className="ag-line-sub">{webhook ? t("agents.webhook.help") : t("agents.webhook.noneHelp")}</div>
      {webhook ? <CopyField value={webhook.url} copyLabel={t("common.copy")} /> : null}
      {canEdit ? (
        <div className="ag-api-actions">
          {webhook ? (
            <>
              <button className="btn sm" disabled={test.isPending} onClick={() => test.mutate()}>
                {test.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
                {test.isPending ? t("agents.webhook.testing") : t("agents.webhook.test")}
              </button>
              <button className="btn sm" onClick={() => setEditing(true)}>
                {t("agents.webhook.edit")}
              </button>
              <RowMenu
                label={t("agents.webhook.menu")}
                busy={remove.isPending}
                actions={[
                  {
                    label: t("agents.webhook.remove"),
                    confirm: t("agents.webhook.removeConfirm"),
                    danger: true,
                    onSelect: () => remove.mutate(),
                  },
                ]}
              />
            </>
          ) : (
            <button className="btn sm" onClick={() => setEditing(true)}>
              <PlusIcon size={14} />
              {t("agents.webhook.set")}
            </button>
          )}
        </div>
      ) : null}
      {test.data ? (
        <p className={`help ${test.data.delivered ? "ag-ok-ink" : "err"}`} role="status">
          {test.data.delivered
            ? t("agents.webhook.testOk")
            : t("agents.webhook.testFailed", { status: test.data.status })}
        </p>
      ) : null}
      {test.isError || remove.isError ? <SaveFailed text={t("prefs.saveFailed")} /> : null}
      {editing ? <WebhookDialog agent={agent} onClose={() => setEditing(false)} /> : null}
    </div>
  );
}

export function ApiSection({ agent, canEdit }: { agent: AgentView; canEdit: boolean }) {
  const { t } = useI18n();
  return (
    <section className="ag-sec" data-section="api" aria-labelledby="ag-sec-api">
      <SectionHead id="ag-sec-api" title={t("agents.section.api")} />
      <div className="card ag-lines">
        <ApiCard agent={agent} canEdit={canEdit} />
        <WebhookCard agent={agent} canEdit={canEdit} />
      </div>
    </section>
  );
}
