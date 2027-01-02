import { ArrowUpRightIcon, PauseIcon } from "@phosphor-icons/react";
import { HandPointingIcon, PencilSimpleIcon } from "../../../components/icons.tsx";
import { useMemo, useState } from "react";
import type { AgentBrowserSession } from "@polen/shared";
import { useNavigate } from "react-router";
import {
  type AgentMailExchange,
  type AgentNow,
  type AgentPerson,
  type AgentSubject,
  type AgentTheme,
  type AgentSubjectDetail,
  type AgentUpcoming,
  type PersonalAgentState,
} from "@polen/shared";
import { LinkedText } from "../../../components/linked-text.tsx";
import { channelLinks } from "../../../components/text-links.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { useConnectors } from "../../personalize/api.ts";
import { ConnectorLogo } from "../../personalize/connectors/connector-logo.tsx";
import {
  agentBrowserApi,
  agentErrorCode,
  agentConversationPath,
  personalAgentApi,
  useAgentBrowserSessions,
  useAgentMutation,
} from "./api.ts";
import { LiveBrowser } from "./live-browser.tsx";
import { initials, themePeople, upcomingLabel } from "./model.ts";
import { LastExchange } from "./subject-mail.tsx";
import { EditTheme } from "./themes.tsx";

function HeldCard({ session, agent }: { session: AgentBrowserSession; agent: PersonalAgentState }) {
  const { t } = useI18n();
  const subject = agent.subjects.find((item) => item.conversationId === session.conversationId);
  const theme = agent.themes.find((item) => item.conversationId === session.conversationId);
  return (
    <div className="pa-now" data-el="held-work">
      <div className="pa-now-title">{subject?.title ?? theme?.name ?? t("personalAgent.all")}</div>
      <div className="pa-now-detail">{t("personalAgent.browser.held")}</div>
      <LiveBrowser conversationId={session.conversationId} held />
    </div>
  );
}

function HeldCards({
  sessions,
  now,
  agent,
  conversationId,
}: {
  sessions: AgentBrowserSession[];
  now: AgentNow[];
  agent: PersonalAgentState;
  conversationId?: string;
}) {
  const held = sessions.filter(
    (session) =>
      session.held &&
      !now.some((item) => item.conversationId === session.conversationId) &&
      (!conversationId || session.conversationId === conversationId),
  );
  return (
    <>
      {held.map((session) => (
        <HeldCard key={session.conversationId} session={session} agent={agent} />
      ))}
    </>
  );
}

function NowCard({
  now,
  agent,
  browser,
}: {
  now: AgentNow;
  agent: PersonalAgentState;
  browser: AgentBrowserSession | undefined;
}) {
  const { t, plural } = useI18n();
  const navigate = useNavigate();
  const stop = useAgentMutation(personalAgentApi.stop);
  const hold = useAgentMutation(agentBrowserApi.hold);
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(now.startedAt)) / 60_000));
  const progress = now.total ? Math.min(100, Math.round(((now.done ?? 0) / now.total) * 100)) : null;
  const detail = [
    now.step,
    now.total ? t("personalAgent.now.progress", { done: now.done ?? 0, total: now.total }) : null,
    plural("personalAgent.now.started", minutes),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="pa-now" data-el="live-work">
      <div className="pa-now-title">{now.title || t("personalAgent.state.working")}</div>
      <div className="pa-now-detail">{detail}</div>
      <div className="pa-progress" aria-hidden={progress === null}>
        {progress === null ? <b className="pa-progress-live" /> : <b style={{ width: `${progress}%` }} />}
      </div>
      {browser ? <LiveBrowser conversationId={now.conversationId} held={browser.held} /> : null}
      <div className="pa-now-actions">
        <button
          type="button"
          className="btn sm"
          disabled={stop.isPending || hold.isPending}
          onClick={() =>
            browser
              ? hold.mutate(now.conversationId)
              : stop.mutate(now.conversationId, {
                  onSettled: () => navigate(agentConversationPath(agent, now.conversationId) ?? "/agents"),
                })
          }
          data-el="take-over"
        >
          <HandPointingIcon size={15} weight="bold" aria-hidden="true" />
          {t("personalAgent.now.takeOver")}
        </button>
        <button
          type="button"
          className="btn sm"
          disabled={stop.isPending}
          onClick={() => stop.mutate(now.conversationId)}
          data-el="pause"
        >
          <PauseIcon size={15} weight="bold" aria-hidden="true" />
          {t("personalAgent.now.pause")}
        </button>
      </div>
    </div>
  );
}

function UpcomingList({ upcoming, timeZone }: { upcoming: AgentUpcoming[]; timeZone: string }) {
  const { t, locale } = useI18n();
  const connectors = useConnectors();
  const apps = (connectors.data?.connectors ?? [])
    .filter((connector) => connector.enabled && connector.status === "ready")
    .map((connector) => connector.name)
    .slice(0, 4)
    .join(", ");
  if (upcoming.length === 0) return <p className="pa-quiet">{t("personalAgent.next.none")}</p>;
  const now = new Date();
  return (
    <div className="pa-box" data-el="up-next">
      {upcoming.slice(0, 5).map((item) => (
        <div key={`${item.at}-${item.title}`} className="pa-box-row pa-next">
          <span className="pa-next-at">
            {upcomingLabel(item, { locale, timeZone, now, dayLabel: (day) => t("personalAgent.next.day", { day }) })}
          </span>
          <span>
            {item.kind === "brief"
              ? t("personalAgent.next.brief")
              : item.kind === "check"
                ? t("personalAgent.next.check")
                : item.title}
            {item.kind !== "task" && apps ? <span className="pa-next-sub">{apps}</span> : null}
          </span>
        </div>
      ))}
    </div>
  );
}

export function WorkPanel({ agent }: { agent: PersonalAgentState }) {
  const { t } = useI18n();
  const run = useAgentMutation(personalAgentApi.run);
  const sessions = useAgentBrowserSessions().data ?? [];
  const anyHeld = sessions.some((session) => session.held);
  return (
    <aside className="pa-side" aria-label={t("personalAgent.now.title")} data-el="work-panel">
      <div className="pa-label">
        <span className={agent.now.length > 0 ? "pa-live on" : "pa-live"} aria-hidden="true" />
        {t("personalAgent.now.title")}
      </div>
      <HeldCards sessions={sessions} now={agent.now} agent={agent} />
      {agent.now.length > 0 ? (
        agent.now.map((now) => (
          <NowCard
            key={now.conversationId}
            now={now}
            agent={agent}
            browser={sessions.find((session) => session.conversationId === now.conversationId)}
          />
        ))
      ) : anyHeld ? null : (
        <div className="pa-now idle">
          <div className="pa-now-detail">{t("personalAgent.now.idle")}</div>
          {agent.status === "on" && !agent.overCap ? (
            <div className="pa-now-actions">
              <button type="button" className="btn sm" disabled={run.isPending} onClick={() => run.mutate("check")}>
                {t("personalAgent.now.checkNow")}
              </button>
            </div>
          ) : null}
          {run.isError ? (
            <p className="help err" role="alert">
              {t(`personalAgent.error.${agentErrorCode(run.error)}`)}
            </p>
          ) : null}
        </div>
      )}
      <div className="pa-label">{t("personalAgent.next.title")}</div>
      <UpcomingList upcoming={agent.upcoming} timeZone={agent.timeZone} />
    </aside>
  );
}

function ConversationWork({ agent, conversationId }: { agent: PersonalAgentState; conversationId: string }) {
  const { t } = useI18n();
  const sessions = useAgentBrowserSessions().data ?? [];
  const now = agent.now.filter((item) => item.conversationId === conversationId);
  const held = sessions.some((session) => session.held && session.conversationId === conversationId);
  if (now.length === 0 && !held) return null;
  return (
    <>
      <div className="pa-label">
        <span className={now.length > 0 ? "pa-live on" : "pa-live"} aria-hidden="true" />
        {t("personalAgent.now.title")}
      </div>
      <HeldCards sessions={sessions} now={now} agent={agent} conversationId={conversationId} />
      {now.map((item) => (
        <NowCard
          key={item.conversationId}
          now={item}
          agent={agent}
          browser={sessions.find((session) => session.conversationId === item.conversationId)}
        />
      ))}
    </>
  );
}

function People({ people, channels }: { people: AgentPerson[]; channels: ReturnType<typeof channelLinks> }) {
  const { t } = useI18n();
  if (people.length === 0) return null;
  return (
    <>
      <div className="pa-label">{t("personalAgent.panel.people")}</div>
      <div className="pa-people">
        {people.map((person) => (
          <div key={person.name} className="pa-person" data-el="subject-person">
            <span className="pa-avatar" aria-hidden="true">
              {initials(person.name)}
            </span>
            <span className="pa-person-text">
              {person.name}
              {person.detail ? (
                <span className="pa-next-sub">
                  <LinkedText text={person.detail} channels={channels} />
                </span>
              ) : null}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

export function ThemePanel({
  theme,
  subjects,
  agent,
}: {
  theme: AgentTheme;
  subjects: AgentSubject[];
  agent: PersonalAgentState;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const ids = new Set(subjects.map((subject) => subject.id));
  const upcoming = agent.upcoming.filter((item) => item.subjectId !== null && ids.has(item.subjectId));
  return (
    <aside className="pa-side" aria-label={theme.name} data-el="theme-panel">
      <ConversationWork agent={agent} conversationId={theme.conversationId} />
      <div className="pa-label">
        {t("personalAgent.theme.instructionsTitle")}
        <button
          type="button"
          className="ib"
          aria-label={t("personalAgent.theme.editNamed", { name: theme.name })}
          onClick={() => setEditing(true)}
          data-el="theme-edit"
        >
          <PencilSimpleIcon size={16} weight="bold" />
        </button>
      </div>
      {theme.instructions ? (
        <p className="pa-theme-text">{theme.instructions}</p>
      ) : (
        <p className="pa-quiet">{t("personalAgent.theme.noInstructions")}</p>
      )}
      <People people={themePeople(subjects)} channels={channelLinks(subjects.flatMap((subject) => subject.sources))} />
      {upcoming.length > 0 ? (
        <>
          <div className="pa-label">{t("personalAgent.next.title")}</div>
          <UpcomingList upcoming={upcoming} timeZone={agent.timeZone} />
        </>
      ) : null}
      {editing ? <EditTheme theme={theme} onClose={() => setEditing(false)} /> : null}
    </aside>
  );
}

export function SubjectPanel({
  detail,
  agent,
  mail,
}: {
  detail: AgentSubjectDetail;
  agent: PersonalAgentState;
  mail: AgentMailExchange | null;
}) {
  const { t } = useI18n();
  const update = useAgentMutation((state: "done" | "working") =>
    personalAgentApi.updateSubject(detail.subject.id, { state }),
  );
  const subject = detail.subject;
  const channels = useMemo(() => channelLinks(subject.sources), [subject.sources]);
  return (
    <aside className="pa-side" aria-label={subject.title} data-el="subject-panel">
      <ConversationWork agent={agent} conversationId={subject.conversationId} />
      {mail ? <LastExchange exchange={mail} /> : null}
      <div className="pa-label">{t("personalAgent.panel.sources")}</div>
      {subject.sources.length === 0 ? (
        <p className="pa-quiet">{t("personalAgent.panel.empty")}</p>
      ) : (
        <div className="pa-box" data-el="subject-sources">
          {subject.sources.map((source) => {
            const key = `${source.app}-${source.title}`;
            const app = (
              <span className="pa-source-tile" aria-hidden="true">
                <ConnectorLogo name={source.app} size={14} />
              </span>
            );
            const where = source.detail ? `${source.app} · ${source.detail}` : source.app;
            return source.url ? (
              <a
                key={key}
                className="pa-box-row pa-source"
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                data-el="subject-source"
              >
                {app}
                <span className="pa-source-text">
                  <span className="pa-source-title">{source.title}</span>
                  <span className="pa-next-sub">
                    {where}
                    <ArrowUpRightIcon className="pa-source-go" size={12} weight="bold" aria-hidden="true" />
                  </span>
                </span>
              </a>
            ) : (
              <div key={key} className="pa-box-row pa-source" data-el="subject-source">
                {app}
                <span className="pa-source-text">
                  <LinkedText text={source.title} channels={channels} />
                  <span className="pa-next-sub">
                    <LinkedText text={where} channels={channels} />
                  </span>
                </span>
              </div>
            );
          })}
        </div>
      )}
      <People people={subject.people} channels={channels} />
      {detail.upcoming.length > 0 ? (
        <>
          <div className="pa-label">{t("personalAgent.panel.willDo")}</div>
          <UpcomingList upcoming={detail.upcoming} timeZone={agent.timeZone} />
        </>
      ) : null}
      <div className="pa-side-foot">
        <button
          type="button"
          className="btn sm g"
          disabled={update.isPending}
          onClick={() => update.mutate(subject.state === "done" ? "working" : "done")}
          data-el="subject-done"
        >
          {subject.state === "done" ? t("personalAgent.panel.reopen") : t("personalAgent.panel.markDone")}
        </button>
      </div>
    </aside>
  );
}
