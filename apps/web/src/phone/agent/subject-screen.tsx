import { DotsThreeIcon } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { useParams } from "react-router";
import type { AgentDone, AgentMailExchange, AgentSubject, AgentSubjectDetail, AgentUpcoming } from "@polen/shared";
import { channelLinks } from "../../components/text-links.ts";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useAgentSubject, useSubjectMail } from "../../screens/agents/personal/api.ts";
import { AgentArtifactAside, useOpenArtifact } from "../../screens/agents/personal/artifact-aside.tsx";
import { useUndo } from "../../screens/agents/personal/use-undo.ts";
import { FileSheet } from "../file/file-sheet.tsx";
import { PhoneRoom, RoomButton } from "../room.tsx";
import { OpenRow } from "../rows.tsx";
import { Sheet } from "../sheet.tsx";
import { PhoneListError } from "../states.tsx";
import { feel } from "../touch.ts";
import { PhoneAgentThread } from "./agent-thread.tsx";
import { GlanceLine } from "./glance-line.tsx";
import { HeldCards } from "./held-cards.tsx";
import { InsideLine } from "./inside-line.tsx";
import { subjectsPath } from "./paths.ts";
import { LatePill } from "../late-pill.tsx";
import { nowByConversation, subjectGlance, type Glance } from "./subject-glance.ts";
import { StoppedCard } from "./stopped-card.tsx";
import { InsideLoading } from "./inside-loading.tsx";
import { markOf, useSubjectMark } from "./subject-marks.ts";
import { LastMail, LeadPart, People, Sources } from "./subject-parts.tsx";
import { headGlance, workSteps } from "./subject-work.ts";
import { WorkSteps } from "./work-steps.tsx";
import { NotHere, WithAgent, type ReadyAgent } from "./with-agent.tsx";

const noSteps: AgentUpcoming[] = [];

function SubjectOptions({ subject }: { subject: AgentSubject }) {
  const { t } = useI18n();
  const mark = useSubjectMark();
  const [open, setOpen] = useState(false);
  const { icon, label } = markOf(subject);
  return (
    <>
      <RoomButton
        label={t("phoneScreens.agent.subjects.options")}
        opens="dialog"
        onClick={() => {
          feel("tap");
          setOpen(true);
        }}
      >
        <DotsThreeIcon size={22} weight="bold" aria-hidden="true" />
      </RoomButton>
      {open ? (
        <Sheet title={subject.title} onClose={() => setOpen(false)}>
          <OpenRow
            icon={icon}
            label={t(label)}
            acts
            onOpen={() => {
              setOpen(false);
              mark(subject);
            }}
          />
        </Sheet>
      ) : null}
    </>
  );
}

function MarkPill({ subject, shown }: { subject: AgentSubject; shown: boolean }) {
  const { t } = useI18n();
  const mark = useSubjectMark();
  const { icon: MarkIcon, label } = markOf(subject);
  return (
    <button
      type="button"
      className="ph-jump ph-act ph-glass"
      data-visible={shown}
      aria-hidden={!shown}
      tabIndex={shown ? 0 : -1}
      onClick={() => mark(subject)}
      data-el="subject-done"
    >
      <MarkIcon size={18} weight="bold" aria-hidden="true" />
      {t(label)}
    </button>
  );
}

function SubjectLead({
  agent,
  subject,
  done,
  upcoming,
  glance,
  mail,
}: {
  agent: ReadyAgent;
  subject: AgentSubject;
  done: AgentDone[];
  upcoming: AgentUpcoming[];
  glance: Glance;
  mail: AgentMailExchange | null;
}) {
  const { t } = useI18n();
  const channels = useMemo(() => channelLinks(subject.sources), [subject.sources]);
  return (
    <>
      <h1 className="ph-inside-name">{subject.title}</h1>
      <InsideLine live={glance.tone === "busy" ? subject.conversationId : null}>
        <GlanceLine glance={headGlance(glance)} />
      </InsideLine>
      <WorkSteps steps={workSteps({ done, glance, upcoming })} timeZone={agent.timeZone} />
      <LastMail exchange={mail} />
      <Sources sources={subject.sources} channels={channels} />
      <People people={subject.people} channels={channels} />
      <LeadPart title={t("phoneScreens.agent.talk")} />
    </>
  );
}

function OpenSubject({ agent, detail, offline }: { agent: ReadyAgent; detail: AgentSubjectDetail; offline: boolean }) {
  const { t } = useI18n();
  const undo = useUndo();
  const openArtifact = useOpenArtifact();
  const { id, conversationId } = detail.subject;
  const subject = agent.subjects.find((item) => item.id === id) ?? detail.subject;
  const mail = useSubjectMail(id, detail.subject.sources.length > 0).data ?? null;
  const glance = subjectGlance(subject, nowByConversation(agent.now).get(conversationId));
  const done = useMemo(
    () => agent.done.filter((entry) => entry.subjectId === id || entry.conversationId === conversationId),
    [agent.done, id, conversationId],
  );
  const approvalIds = useMemo(() => new Set(detail.approvalIds), [detail.approvalIds]);
  return (
    <PhoneAgentThread
      key={conversationId}
      conversationId={conversationId}
      subjects={agent.subjects}
      briefTime={agent.schedule.briefTime}
      notes={detail.notes}
      done={done}
      approvalIds={approvalIds}
      sources={subject.sources}
      mail={mail}
      placeholder={t("personalAgent.composer.subject", { title: subject.title })}
      emptyText={t("personalAgent.emptySubject")}
      undo={undo}
      offline={offline}
      start={glance.tone === "need" ? "bottom" : "top"}
      room={{
        parent: subjectsPath,
        lead: (
          <SubjectLead
            agent={agent}
            subject={subject}
            done={done}
            upcoming={subject.state === "done" ? noSteps : detail.upcoming}
            glance={glance}
            mail={mail}
          />
        ),
        act: (shown) => <MarkPill subject={subject} shown={shown} />,
        title: (scrolled) => (
          <LatePill title={subject.title} shown={scrolled}>
            <GlanceLine glance={glance} />
          </LatePill>
        ),
        actions: <SubjectOptions subject={subject} />,
        over: openArtifact ? (
          <AgentArtifactAside conversationId={conversationId} artifactId={openArtifact} pane={FileSheet} />
        ) : null,
      }}
      after={() => (
        <>
          <HeldCards agent={agent} conversationId={conversationId} />
          <StoppedCard agent={agent} />
        </>
      )}
    />
  );
}

function SubjectOf({ agent, id, offline }: { agent: ReadyAgent; id: string; offline: boolean }) {
  const { t } = useI18n();
  const detail = useAgentSubject(id);
  if (detail.data) return <OpenSubject agent={agent} detail={detail.data} offline={offline} />;
  if (detail.isLoading) return <InsideLoading title={agent.subjects.find((subject) => subject.id === id)?.title} />;
  if (detail.error instanceof ApiError && detail.error.status === 404)
    return <NotHere title={t("personalAgent.subjectNotFound")} />;
  return (
    <PhoneRoom parent={subjectsPath}>
      <PhoneListError
        error={detail.error}
        title={t("phoneScreens.agent.subjects.failed")}
        text={t("phoneScreens.agent.failedHelp")}
        onRetry={() => detail.refetch()}
      />
    </PhoneRoom>
  );
}

export function PhoneSubjectScreen() {
  const { subjectId = "" } = useParams();
  return (
    <WithAgent parent={subjectsPath} loading={<InsideLoading />}>
      {(agent, offline) => <SubjectOf key={subjectId} agent={agent} id={subjectId} offline={offline} />}
    </WithAgent>
  );
}
