import {
  ArrowLeftIcon,
  CloudIcon,
  DownloadSimpleIcon,
  GearSixIcon,
  GitBranchIcon,
  LaptopIcon,
  ListMagnifyingGlassIcon,
  LockSimpleIcon,
  PaperclipIcon,
  XIcon,
} from "@phosphor-icons/react";
import { ProjectsIcon, SearchIcon, TemporaryIcon } from "../../components/icons.tsx";
import { useDeferredValue, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import type { CompanyAuditEvent, CompanyChatEntry, CompanyModelSource, ProviderId } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ProviderLogo } from "../../components/brand.tsx";
import { EmptyState, ErrorState, Loading } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { formatClock, useI18n } from "../../lib/i18n.tsx";
import { SettingsPage } from "../personalize/settings-layout.tsx";
import { CompanyPersonAvatar } from "../../components/company-person-avatar.tsx";
import { companyApi, type ChatFilter, type EventFilter } from "./api.ts";
import { DriveActionFilter, DriveAuditView } from "./drive-admin-screens.tsx";
import { auditActionText, canOpenChat, eventOwner, eventTarget, touchesKey } from "./audit.ts";
import { displayName } from "./format.ts";
import { useMoney } from "./money.ts";
import { useAuditEvents, useChatAudit, useChatDetail, useCompanyMe } from "./queries.ts";
import "./company.css";

type View = "chats" | "events" | "drive";

const sourceText: Record<Exclude<CompanyModelSource, "company">, MessageKey> = {
  plan: "company.audit.ownPlan",
  own_key: "company.audit.ownKey",
  local: "company.audit.local",
};

function engineLogo(entry: CompanyChatEntry): ProviderId | null {
  if (entry.engine === "claude_code") return "claude_code";
  if (entry.engine === "codex") return "codex";
  return null;
}

function Cost({ entry }: { entry: CompanyChatEntry }) {
  const { t } = useI18n();
  const money = useMoney();
  const source = entry.model?.source ?? "company";
  if (source !== "company") return <span className="faint">{t(sourceText[source])}</span>;
  return <>{entry.costMicros === null ? "–" : money(entry.costMicros)}</>;
}

function TableSkeleton({ grid, cells }: { grid: string; cells: number }) {
  const { t } = useI18n();
  return (
    <div className="card co-table" role="status">
      <span className="sr-only">{t("common.loading")}</span>
      {["60%", "48%", "66%", "54%"].map((width, row) => (
        <div key={row} className={`co-row ${grid}`} aria-hidden="true">
          {Array.from({ length: cells }, (_, cell) => (
            <span key={cell} className="skeleton" style={{ width: cell === 2 ? width : 56 }} />
          ))}
        </div>
      ))}
    </div>
  );
}

function ChatRow({ entry }: { entry: CompanyChatEntry }) {
  const { t, plural, locale } = useI18n();
  const name = displayName(entry.person);
  const logo = engineLogo(entry);
  const details = [plural("company.audit.messages", entry.messages)];
  if (entry.files > 0) details.push(plural("company.audit.files", entry.files));
  return (
    <div className="co-row chat-audit-grid" role="row">
      <span className="muted co-small" role="cell">
        {formatClock(locale, entry.at)}
      </span>
      <span className="co-who" role="cell">
        <CompanyPersonAvatar orgId={entry.person.id} name={name} className="av co-av" />
        <span className="co-ellipsis">{name}</span>
      </span>
      <span className="co-two" role="cell">
        {entry.incognito ? (
          <>
            <span className="co-incognito-title">
              <TemporaryIcon size={14} />
              {t("company.audit.incognito")}
            </span>
            <span>
              {t("company.audit.contentNotSaved")} · {details.join(" · ")}
            </span>
          </>
        ) : (
          <>
            {entry.title ?? t("company.audit.untitled")}
            <span className="co-icon-text">
              {entry.place ? (
                <>
                  {entry.place.kind === "repo" ? <GitBranchIcon size={12} /> : <ProjectsIcon size={12} />}
                  <span className="co-ellipsis">{entry.place.name}</span>
                  {" · "}
                </>
              ) : null}
              <span className="co-ellipsis">
                {entry.content === "expired" ? `${t("company.audit.contentExpired")} · ` : ""}
                {details.join(" · ")}
              </span>
            </span>
          </>
        )}
      </span>
      <span className="co-model co-small" role="cell">
        {logo ? <ProviderLogo provider={logo} size={14} /> : null}
        <span className="co-ellipsis">{entry.model?.label ?? "–"}</span>
      </span>
      <span className="num co-end" role="cell">
        <Cost entry={entry} />
      </span>
      <span className="co-end" role="cell">
        {canOpenChat(entry) ? (
          <Link
            className="btn sm"
            to={`/settings/company/audit/chats/${encodeURIComponent(entry.id)}`}
            aria-label={t("company.audit.openChat", { title: entry.title ?? t("company.audit.untitled") })}
          >
            {t("company.audit.open")}
          </Link>
        ) : null}
      </span>
    </div>
  );
}

function ChatsView({ filter }: { filter: ChatFilter }) {
  const { t } = useI18n();
  const chats = useChatAudit(filter);
  if (chats.isLoading) return <TableSkeleton grid="chat-audit-grid" cells={6} />;
  if (chats.error || !chats.data) return <ErrorState error={chats.error} onRetry={() => void chats.refetch()} />;
  return chats.data.entries.length === 0 ? (
    <EmptyState icon={<ListMagnifyingGlassIcon size={24} />} title={t("company.audit.emptyChats")} />
  ) : (
    <div className="card co-table" role="table">
      <div className="co-row co-head chat-audit-grid" role="row">
        <span role="columnheader">{t("company.audit.colWhen")}</span>
        <span role="columnheader">{t("company.audit.colWho")}</span>
        <span role="columnheader">{t("company.audit.colChat")}</span>
        <span role="columnheader">{t("company.audit.colModel")}</span>
        <span role="columnheader" className="co-end">
          {t("company.audit.colCost")}
        </span>
        <span role="columnheader" />
      </div>
      {chats.data.entries.map((entry) => (
        <ChatRow key={entry.id} entry={entry} />
      ))}
    </div>
  );
}

function EventRow({ event, company }: { event: CompanyAuditEvent; company: string }) {
  const { t, locale } = useI18n();
  const who = event.actor.kind === "person" ? event.actor.name : t("company.audit.system", { company });
  const owner = eventOwner(event);
  const fromIcon =
    event.from.kind === "desktop" ? (
      <LaptopIcon size={14} />
    ) : event.from.kind === "computer" ? (
      <CloudIcon size={14} />
    ) : (
      <GearSixIcon size={14} />
    );
  const fromText =
    event.from.kind === "automatic"
      ? t("company.audit.fromAutomatic")
      : (event.from.name ?? t(event.from.kind === "desktop" ? "company.audit.fromDesktop" : "company.audit.fromCloud"));
  return (
    <div className="co-row events-grid" role="row">
      <span className="muted co-small" role="cell">
        {formatClock(locale, event.at)}
      </span>
      <span className="co-who" role="cell">
        <CompanyPersonAvatar
          orgId={event.actor.kind === "person" ? event.actor.id : null}
          name={who}
          className="av co-av"
        />
        <span className="co-ellipsis">{who}</span>
      </span>
      <span className="co-two co-wrap" role="cell">
        {t(auditActionText[event.action], { target: eventTarget(event, t) })}
        {touchesKey(event) ? (
          <span>{t("company.audit.keyNeverLogged")}</span>
        ) : owner ? (
          <span>{t("company.audit.belongsTo", { name: owner })}</span>
        ) : null}
      </span>
      <span className="co-icon-text muted co-small" role="cell">
        {fromIcon}
        <span className="co-ellipsis">{fromText}</span>
      </span>
    </div>
  );
}

function EventsView({ filter }: { filter: EventFilter }) {
  const { t } = useI18n();
  const me = useCompanyMe();
  const events = useAuditEvents(filter);
  if (events.isLoading) return <TableSkeleton grid="events-grid" cells={4} />;
  if (events.error || !events.data) return <ErrorState error={events.error} onRetry={() => void events.refetch()} />;
  return events.data.events.length === 0 ? (
    <EmptyState icon={<ListMagnifyingGlassIcon size={24} />} title={t("company.audit.emptyEvents")} />
  ) : (
    <div className="card co-table" role="table">
      <div className="co-row co-head events-grid" role="row">
        <span role="columnheader">{t("company.audit.colWhen")}</span>
        <span role="columnheader">{t("company.audit.colWho")}</span>
        <span role="columnheader">{t("company.audit.colWhat")}</span>
        <span role="columnheader">{t("company.audit.colFrom")}</span>
      </div>
      {events.data.events.map((event) => (
        <EventRow key={event.seq} event={event} company={me.data?.company.name ?? ""} />
      ))}
    </div>
  );
}

export function AuditScreen() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const viewParam = params.get("view");
  const view: View = viewParam === "events" || viewParam === "drive" ? viewParam : "chats";
  const action = params.get("action") ?? "";
  const incognito = params.get("incognito") === "1";
  const [text, setText] = useState("");
  const query = useDeferredValue(text.trim());
  const chatFilter: ChatFilter = { ...(query ? { query } : {}), ...(incognito ? { incognito } : {}) };
  const eventFilter: EventFilter = query ? { query } : {};
  const go = (next: Partial<{ view: View; incognito: boolean; action: string }>) => {
    const out = new URLSearchParams(params);
    const nextView = next.view ?? view;
    if (nextView === "chats") out.delete("view");
    else out.set("view", nextView);
    const nextAction = nextView === "drive" ? (next.action ?? action) : "";
    if (nextAction) out.set("action", nextAction);
    else out.delete("action");
    if (next.incognito ?? incognito) out.set("incognito", "1");
    else out.delete("incognito");
    setParams(out, { replace: true });
  };
  const views: { id: View; label: MessageKey }[] = [
    { id: "chats", label: "company.audit.viewChats" },
    { id: "events", label: "company.audit.viewSettings" },
    { id: "drive", label: "company.audit.viewDrive" },
  ];
  const search = view === "chats" ? t("company.audit.searchChats") : t("company.audit.searchItems");
  return (
    <SettingsPage
      width="wide"
      title={t("company.audit.title")}
      help={<p>{t("company.audit.chatsFoot")}</p>}
      actions={
        view === "drive" ? null : (
          <a
            className="btn sm"
            href={view === "chats" ? companyApi.chatsCsvUrl(chatFilter) : companyApi.eventsCsvUrl(eventFilter)}
            download
          >
            <DownloadSimpleIcon size={14} />
            {t("company.audit.csv")}
          </a>
        )
      }
    >
      <div className="co-page">
        <div className="co-toolbar">
          <div className="seg" role="tablist">
            {views.map((item) => (
              <button
                key={item.id}
                role="tab"
                aria-selected={view === item.id}
                className={view === item.id ? "on" : ""}
                onClick={() => go({ view: item.id })}
              >
                {t(item.label)}
              </button>
            ))}
          </div>
          {view === "drive" ? (
            <DriveActionFilter value={action} onChange={(next) => go({ action: next })} />
          ) : (
            <label className="field co-search">
              <SearchIcon size={15} className="faint" />
              <input
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder={search}
                aria-label={search}
              />
            </label>
          )}
          {view === "chats" ? (
            <button
              className={`chip${incognito ? " s" : ""}`}
              aria-pressed={incognito}
              onClick={() => go({ incognito: !incognito })}
            >
              <TemporaryIcon size={14} />
              {t("company.audit.includeIncognito")}
              {incognito ? <XIcon size={11} /> : null}
            </button>
          ) : null}
        </div>
        {view === "chats" ? (
          <ChatsView filter={chatFilter} />
        ) : view === "events" ? (
          <EventsView filter={eventFilter} />
        ) : (
          <DriveAuditView filter={action ? { action } : {}} />
        )}
      </div>
    </SettingsPage>
  );
}

export function ChatTranscriptScreen() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const { entryId = "" } = useParams();
  const detail = useChatDetail(entryId);
  const expired = detail.error instanceof ApiError && detail.error.status === 410;
  const title = detail.data
    ? t("company.audit.transcriptTitle", { name: displayName(detail.data.entry.person) })
    : t("company.audit.title");
  return (
    <SettingsPage
      width="wide"
      title={title}
      actions={
        <Link className="btn sm" to="/settings/company/audit">
          <ArrowLeftIcon size={14} />
          {t("company.audit.back")}
        </Link>
      }
    >
      <div className="co-page co-transcript">
        {detail.isLoading ? (
          <Loading />
        ) : detail.error instanceof ApiError && (detail.error.status === 404 || expired) ? (
          <EmptyState
            icon={<ListMagnifyingGlassIcon size={24} />}
            title={t(expired ? "company.audit.expired" : "company.audit.notFound")}
          />
        ) : detail.error || !detail.data ? (
          <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
        ) : (
          <>
            <div className="notice info">
              <LockSimpleIcon size={16} />
              <div className="nx">{t("company.audit.transcriptNote")}</div>
            </div>
            <h2 className="h2">{detail.data.entry.title ?? t("company.audit.untitled")}</h2>
            {detail.data.messages.map((message) =>
              message.role === "user" ? (
                <div key={message.id} className="msg-u">
                  <div className="bubble">{message.text}</div>
                  {message.files.length > 0 ? (
                    <div className="co-icon-text faint co-small">
                      <PaperclipIcon size={12} />
                      {message.files.map((file) => file.name).join(", ")}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div key={message.id} className="msg-a">
                  {message.steps.length > 0 ? (
                    <ul className="co-steps faint co-small">
                      {message.steps.map((step, index) => (
                        <li key={index}>{step.summary}</li>
                      ))}
                    </ul>
                  ) : null}
                  <p className="co-message">{message.text}</p>
                  <div className="faint co-small">
                    {[
                      message.model?.label,
                      formatClock(locale, message.at),
                      message.costMicros !== null ? money(message.costMicros) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </div>
              ),
            )}
          </>
        )}
      </div>
    </SettingsPage>
  );
}
