import { SidebarSimpleIcon, StackIcon } from "../../../components/icons.tsx";
import { useMemo, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import type { PersonalAgentState } from "@polen/shared";
import { RastroSeal } from "../../../components/rastro.tsx";
import { EmptyState, ErrorState } from "../../../components/states.tsx";
import { ApiError } from "../../../lib/api.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { microsToDollars } from "../../personalize/api.ts";
import { useAgentSubject, usePersonalAgent, useSubjectMail, useUpdateAgent } from "./api.ts";
import { AgentThread } from "./agent-thread.tsx";
import { AgentArtifactAside, useOpenArtifact } from "./artifact-aside.tsx";
import {
  AgentChatSkeleton,
  PersonalAgentSkeleton,
  SubjectPanelSkeleton,
  agentPanelKey,
  readAgentPanel,
} from "./agent-skeleton.tsx";
import { runningConversations, subjectStatus, themeGroups } from "./model.ts";
import { SubjectsColumn } from "./subjects-column.tsx";
import { ThemeMore, ThemeProposalCard, ThemeRemoved } from "./themes.tsx";
import { SubjectPanel, ThemePanel, WorkPanel } from "./work-panel.tsx";
import { useStatusLine } from "./use-status-line.ts";
import { useUndo } from "./use-undo.ts";
import "./personal-agent.css";

const noIds: ReadonlySet<string> = new Set();

function usePanel(): [boolean, () => void] {
  const [open, setOpen] = useState(readAgentPanel);
  const toggle = () =>
    setOpen((current) => {
      try {
        window.localStorage.setItem(agentPanelKey, current ? "closed" : "open");
      } catch {
        return !current;
      }
      return !current;
    });
  return [open, toggle];
}

function AgentOff({ agent }: { agent: PersonalAgentState }) {
  const { t } = useI18n();
  const update = useUpdateAgent();
  return (
    <main className="main pa-off">
      <div className="pa-off-box" data-el="agent-off">
        <RastroSeal size={64} radius={999} />
        <h1 className="pa-off-title">{t("personalAgent.home")}</h1>
        <p className="pa-off-lead">
          {t("personalAgent.off.lead", { time: agent.schedule.briefTime, hours: agent.schedule.everyHours })}
        </p>
        <button
          type="button"
          className="btn p"
          disabled={update.isPending}
          onClick={() => update.mutate({ status: "on" })}
          data-el="agent-start"
        >
          {t("personalAgent.off.start")}
        </button>
        {update.isError ? (
          <p className="help err" role="alert">
            {t("personalAgent.off.failed")}
          </p>
        ) : null}
      </div>
    </main>
  );
}

function StoppedNotice({ agent }: { agent: PersonalAgentState }) {
  const { t } = useI18n();
  const update = useUpdateAgent();
  if (agent.status === "paused")
    return (
      <div className="notice pa-notice" role="status">
        <div className="nx">{t("personalAgent.paused.lead")}</div>
        <button
          type="button"
          className="btn sm"
          disabled={update.isPending}
          onClick={() => update.mutate({ status: "on" })}
        >
          {t("personalAgent.paused.resume")}
        </button>
      </div>
    );
  if (agent.overCap)
    return (
      <div className="notice warn pa-notice" role="status">
        <div className="nx">{t("personalAgent.overCap.lead", { cap: `US$ ${microsToDollars(agent.capMicros)}` })}</div>
      </div>
    );
  return null;
}

function ChatHeader({
  title,
  line,
  lineTone,
  emoji,
  more,
  panelOpen,
  onTogglePanel,
  notice,
}: {
  title: string;
  line: ReactNode;
  lineTone: "live" | "need" | "plain";
  emoji?: string;
  more?: ReactNode;
  panelOpen: boolean;
  onTogglePanel: () => void;
  notice: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <>
      <div className="top b pa-top">
        {emoji ? (
          <span className="pa-emoji pa-top-emoji" aria-hidden="true">
            {emoji}
          </span>
        ) : null}
        <div className="pa-top-text">
          <span className="pa-top-title">{title}</span>
          <span className={`pa-top-line ${lineTone}`}>
            {lineTone === "live" ? <b aria-hidden="true" /> : null}
            {line}
          </span>
        </div>
        <span className="sp" />
        {more}
        <button
          type="button"
          className="ib"
          aria-label={t("personalAgent.panel.toggle")}
          title={t("personalAgent.panel.toggle")}
          aria-pressed={panelOpen}
          onClick={onTogglePanel}
          data-el="toggle-work"
        >
          <SidebarSimpleIcon size={18} weight="bold" mirrored />
        </button>
      </div>
      {notice}
    </>
  );
}

function NotFound({ title }: { title: string }) {
  const { t } = useI18n();
  return (
    <section className="pa-chat">
      <EmptyState icon={<StackIcon size={24} />} title={title}>
        <Link className="btn" to="/agents">
          {t("personalAgent.back")}
        </Link>
      </EmptyState>
    </section>
  );
}

function themeProposal(agent: PersonalAgentState, conversationId: string): ReactNode {
  const proposal = agent.themeProposal;
  if (!proposal || proposal.conversationId !== conversationId) return null;
  return <ThemeProposalCard key={proposal.id} proposal={proposal} subjects={agent.subjects} />;
}

function SubjectView({
  agent,
  running,
  subjectId,
  panelOpen,
  onTogglePanel,
  undo,
}: {
  agent: PersonalAgentState;
  running: ReadonlySet<string>;
  subjectId: string;
  panelOpen: boolean;
  onTogglePanel: () => void;
  undo: ReturnType<typeof useUndo>;
}) {
  const { t } = useI18n();
  const detail = useAgentSubject(subjectId);
  const mail = useSubjectMail(subjectId, (detail.data?.subject.sources.length ?? 0) > 0).data ?? null;
  const done = useMemo(
    () =>
      agent.done.filter(
        (entry) =>
          entry.subjectId === subjectId ||
          (detail.data !== undefined && entry.conversationId === detail.data.subject.conversationId),
      ),
    [agent.done, subjectId, detail.data],
  );
  const approvalIds = useMemo(() => new Set(detail.data?.approvalIds ?? []), [detail.data?.approvalIds]);
  if (detail.isLoading)
    return (
      <>
        <AgentChatSkeleton title={null} placeholder="" />
        {panelOpen ? <SubjectPanelSkeleton /> : null}
      </>
    );
  if (detail.error instanceof ApiError && detail.error.status === 404)
    return <NotFound title={t("personalAgent.subjectNotFound")} />;
  if (detail.error || !detail.data)
    return (
      <section className="pa-chat">
        <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
      </section>
    );
  const subject = detail.data.subject;
  const status = subjectStatus(subject, running.has(subject.conversationId));
  return (
    <>
      <AgentThread
        key={subject.conversationId}
        conversationId={subject.conversationId}
        subjects={agent.subjects}
        briefTime={agent.schedule.briefTime}
        notes={detail.data.notes}
        done={done}
        approvalIds={approvalIds}
        sources={subject.sources}
        mail={mail}
        placeholder={t("personalAgent.composer.subject", { title: subject.title })}
        emptyText={t("personalAgent.emptySubject")}
        onUndo={(entry) => void undo.undo(entry)}
        undoError={undo.error}
        header={
          <ChatHeader
            title={subject.title}
            line={status.statusLine ?? t(status.label)}
            lineTone={status.tone === "need" ? "need" : status.tone === "busy" ? "live" : "plain"}
            panelOpen={panelOpen}
            onTogglePanel={onTogglePanel}
            notice={<StoppedNotice agent={agent} />}
          />
        }
      />
      {panelOpen ? <SubjectPanel detail={detail.data} agent={agent} mail={mail} /> : null}
    </>
  );
}

function ThemeView({
  agent,
  themeId,
  panelOpen,
  onTogglePanel,
  undo,
}: {
  agent: PersonalAgentState;
  themeId: string;
  panelOpen: boolean;
  onTogglePanel: () => void;
  undo: ReturnType<typeof useUndo>;
}) {
  const { t, plural } = useI18n();
  const group = useMemo(
    () => themeGroups(agent.themes, agent.subjects).themes.find((item) => item.theme.id === themeId),
    [agent.themes, agent.subjects, themeId],
  );
  const conversationId = group?.theme.conversationId;
  const done = useMemo(
    () => agent.done.filter((entry) => entry.conversationId === conversationId),
    [agent.done, conversationId],
  );
  if (!group) return <NotFound title={t("personalAgent.theme.notFound")} />;
  const { theme, subjects, waiting } = group;
  const live = agent.now.find((item) => item.conversationId === theme.conversationId);
  return (
    <>
      <AgentThread
        key={theme.conversationId}
        conversationId={theme.conversationId}
        subjects={agent.subjects}
        briefTime={agent.schedule.briefTime}
        notes={[]}
        done={done}
        approvalIds={noIds}
        sources={[]}
        placeholder={t("personalAgent.composer.subject", { title: theme.name })}
        emptyText={t("personalAgent.theme.thread", { name: theme.name })}
        onUndo={(entry) => void undo.undo(entry)}
        undoError={undo.error}
        proposal={themeProposal(agent, theme.conversationId)}
        header={
          <ChatHeader
            title={theme.name}
            emoji={theme.emoji}
            line={
              live ? (
                live.title || t("personalAgent.state.working")
              ) : (
                <span>
                  {subjects.length === 0
                    ? t("personalAgent.theme.empty")
                    : plural("personalAgent.theme.subjects", subjects.length)}
                  {waiting > 0 ? (
                    <>
                      {", "}
                      <span className="need">{plural("personalAgent.homeCard.needs", waiting)}</span>
                    </>
                  ) : null}
                </span>
              )
            }
            lineTone={live ? "live" : "plain"}
            more={<ThemeMore theme={theme} />}
            panelOpen={panelOpen}
            onTogglePanel={onTogglePanel}
            notice={<StoppedNotice agent={agent} />}
          />
        }
      />
      {panelOpen ? <ThemePanel theme={theme} subjects={subjects} agent={agent} /> : null}
    </>
  );
}

export function PersonalAgentScreen({ mode }: { mode: "all" | "subject" | "theme" | "list" }) {
  const { t } = useI18n();
  const { subjectId, themeId } = useParams();
  const agent = usePersonalAgent();
  const statusLine = useStatusLine(agent.data);
  const [storedPanel, togglePanel] = usePanel();
  const openArtifact = useOpenArtifact();
  const panelOpen = storedPanel && !openArtifact;
  const undo = useUndo();
  const loaded = agent.data;
  const homeDone = useMemo(() => {
    if (!loaded) return [];
    const home = loaded.homeConversationId;
    return loaded.done.filter((entry) => entry.conversationId === home);
  }, [loaded]);

  if (agent.isLoading) return <PersonalAgentSkeleton mode={mode} panelOpen={panelOpen} />;
  if (agent.error || !agent.data)
    return (
      <main className="main">
        <ErrorState error={agent.error} onRetry={() => void agent.refetch()} />
      </main>
    );
  const state = agent.data;
  if (state.status === "off" || !state.homeConversationId) return <AgentOff agent={state} />;
  const live = state.now.find((item) => item.conversationId === state.homeConversationId) ?? state.now[0];
  const running = runningConversations(state.now);

  return (
    <main className="main pa" data-mode={mode} data-panel={panelOpen ? "open" : "closed"}>
      <SubjectsColumn
        agent={state}
        running={running}
        statusLine={statusLine}
        subjectId={mode === "subject" ? (subjectId ?? null) : null}
        themeId={mode === "theme" ? (themeId ?? null) : null}
      />
      {mode === "subject" && subjectId ? (
        <SubjectView
          key={subjectId}
          agent={state}
          running={running}
          subjectId={subjectId}
          panelOpen={panelOpen}
          onTogglePanel={togglePanel}
          undo={undo}
        />
      ) : mode === "theme" ? (
        <ThemeView
          key={themeId}
          agent={state}
          themeId={themeId ?? ""}
          panelOpen={panelOpen}
          onTogglePanel={togglePanel}
          undo={undo}
        />
      ) : (
        <>
          <AgentThread
            key={state.homeConversationId}
            conversationId={state.homeConversationId}
            subjects={state.subjects}
            briefTime={state.schedule.briefTime}
            notes={[]}
            done={homeDone}
            approvalIds={noIds}
            sources={[]}
            placeholder={t("personalAgent.composer.all")}
            emptyText={t("personalAgent.emptyThread")}
            onUndo={(entry) => void undo.undo(entry)}
            undoError={undo.error}
            proposal={themeProposal(state, state.homeConversationId)}
            header={
              <ChatHeader
                title={t("personalAgent.all")}
                line={live ? live.title || t("personalAgent.state.working") : statusLine}
                lineTone={live ? "live" : "plain"}
                panelOpen={panelOpen}
                onTogglePanel={togglePanel}
                notice={
                  <>
                    <StoppedNotice agent={state} />
                    <ThemeRemoved />
                  </>
                }
              />
            }
          />
          {panelOpen ? <WorkPanel agent={state} /> : null}
        </>
      )}
      {openArtifact && mode !== "list" ? (
        <AgentArtifactAside
          conversationId={
            state.subjects.find((subject) => subject.id === subjectId)?.conversationId ??
            state.themes.find((theme) => theme.id === themeId)?.conversationId ??
            state.homeConversationId
          }
          artifactId={openArtifact}
        />
      ) : null}
    </main>
  );
}
