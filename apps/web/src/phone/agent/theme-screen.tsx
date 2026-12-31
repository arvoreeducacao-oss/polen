import { DotsThreeIcon } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { useParams } from "react-router";
import type { AgentTheme } from "@polen/shared";
import { channelLinks } from "../../components/text-links.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { AgentArtifactAside, useOpenArtifact } from "../../screens/agents/personal/artifact-aside.tsx";
import { themeGroups, themePeople, type ThemeGroup } from "../../screens/agents/personal/model.ts";
import { useUndo } from "../../screens/agents/personal/use-undo.ts";
import { FileSheet } from "../file/file-sheet.tsx";
import { useNeedsYou } from "../needs-you.ts";
import { RoomButton } from "../room.tsx";
import { feel } from "../touch.ts";
import { PhoneAgentThread } from "./agent-thread.tsx";
import { GlanceLine } from "./glance-line.tsx";
import { HeldCards } from "./held-cards.tsx";
import { InsideLine } from "./inside-line.tsx";
import { subjectsPath } from "./paths.ts";
import { LatePill } from "../late-pill.tsx";
import { workGlance, type Glance } from "./subject-glance.ts";
import { StoppedCard } from "./stopped-card.tsx";
import { InsideLoading } from "./inside-loading.tsx";
import { LeadPart, People } from "./subject-parts.tsx";
import { SubjectRows } from "./subject-rows.tsx";
import { nextSteps } from "./subject-work.ts";
import { PhoneThemeProposal } from "./theme-proposal.tsx";
import { EditThemeSheet } from "./theme-sheet.tsx";
import { NotHere, WithAgent, type ReadyAgent } from "./with-agent.tsx";
import { WorkSteps } from "./work-steps.tsx";

const noIds: ReadonlySet<string> = new Set();

function ThemeLine({ group, glance }: { group: ThemeGroup; glance: Glance | null }) {
  const { t, plural } = useI18n();
  if (glance) return <GlanceLine glance={glance} />;
  const { subjects, waiting } = group;
  return (
    <span className="ph-strip-line">
      <span className="ph-cut">
        {subjects.length === 0
          ? t("personalAgent.theme.empty")
          : plural("personalAgent.theme.subjects", subjects.length)}
        {waiting > 0 ? `, ${plural("personalAgent.homeCard.needs", waiting)}` : null}
      </span>
    </span>
  );
}

function ThemeLead({
  agent,
  group,
  glance,
  onEdit,
}: {
  agent: ReadyAgent;
  group: ThemeGroup;
  glance: Glance | null;
  onEdit: () => void;
}) {
  const { t } = useI18n();
  const { theme, subjects } = group;
  const upcoming = useMemo(() => {
    const own = new Set(subjects.map((subject) => subject.id));
    return nextSteps(agent.upcoming.filter((item) => item.subjectId !== null && own.has(item.subjectId)));
  }, [agent.upcoming, subjects]);
  const channels = useMemo(() => channelLinks(subjects.flatMap((subject) => subject.sources)), [subjects]);
  return (
    <>
      <h1 className="ph-inside-name">
        <span className="pa-emoji" aria-hidden="true">
          {theme.emoji}{" "}
        </span>
        {theme.name}
      </h1>
      <InsideLine live={glance ? theme.conversationId : null}>
        <ThemeLine group={group} glance={glance} />
      </InsideLine>
      <LeadPart
        title={t("personalAgent.theme.instructionsTitle")}
        end={
          <button
            type="button"
            className="ph-section-go"
            aria-label={t("personalAgent.theme.editNamed", { name: theme.name })}
            aria-haspopup="dialog"
            onClick={onEdit}
            data-el="theme-edit"
          >
            {t("common.edit")}
          </button>
        }
      >
        <p className="ph-theme-text">{theme.instructions || t("personalAgent.theme.noInstructions")}</p>
      </LeadPart>
      {subjects.length > 0 ? (
        <LeadPart title={t("personalAgent.subjects")}>
          <SubjectRows agent={agent} subjects={subjects} />
        </LeadPart>
      ) : null}
      <People people={themePeople(subjects)} channels={channels} />
      {upcoming.length > 0 ? (
        <LeadPart title={t("personalAgent.next.title")}>
          <WorkSteps steps={upcoming} timeZone={agent.timeZone} />
        </LeadPart>
      ) : null}
      <LeadPart title={t("phoneScreens.agent.talk")} />
    </>
  );
}

function OpenTheme({ agent, group, offline }: { agent: ReadyAgent; group: ThemeGroup; offline: boolean }) {
  const { t } = useI18n();
  const undo = useUndo();
  const openArtifact = useOpenArtifact();
  const [editing, setEditing] = useState<AgentTheme | null>(null);
  const { theme } = group;
  const { conversationId } = theme;
  const asks = useNeedsYou().some((item) => item.conversationId === conversationId);
  const now = agent.now.find((item) => item.conversationId === conversationId);
  const glance = now ? workGlance(now, theme.name) : null;
  const done = useMemo(
    () => agent.done.filter((entry) => entry.conversationId === conversationId),
    [agent.done, conversationId],
  );
  const proposal = agent.themeProposal?.conversationId === conversationId ? agent.themeProposal : null;
  const edit = () => {
    feel("tap");
    setEditing(theme);
  };
  return (
    <>
      <PhoneAgentThread
        key={conversationId}
        conversationId={conversationId}
        subjects={agent.subjects}
        briefTime={agent.schedule.briefTime}
        notes={[]}
        done={done}
        approvalIds={noIds}
        sources={[]}
        placeholder={t("personalAgent.composer.subject", { title: theme.name })}
        emptyText={t("personalAgent.theme.thread", { name: theme.name })}
        undo={undo}
        offline={offline}
        start={asks || proposal ? "bottom" : "top"}
        room={{
          parent: subjectsPath,
          lead: <ThemeLead agent={agent} group={group} glance={glance} onEdit={edit} />,
          title: (scrolled) => (
            <LatePill title={theme.name} shown={scrolled}>
              <ThemeLine group={group} glance={glance} />
            </LatePill>
          ),
          actions: (
            <RoomButton label={t("personalAgent.theme.more", { name: theme.name })} opens="dialog" onClick={edit}>
              <DotsThreeIcon size={22} weight="bold" aria-hidden="true" />
            </RoomButton>
          ),
          over: openArtifact ? (
            <AgentArtifactAside conversationId={conversationId} artifactId={openArtifact} pane={FileSheet} />
          ) : null,
        }}
        after={() => (
          <>
            {proposal ? <PhoneThemeProposal key={proposal.id} proposal={proposal} subjects={agent.subjects} /> : null}
            <HeldCards agent={agent} conversationId={conversationId} />
            <StoppedCard agent={agent} />
          </>
        )}
      />
      {editing ? <EditThemeSheet theme={editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

export function PhoneThemeScreen() {
  const { t } = useI18n();
  const { themeId = "" } = useParams();
  return (
    <WithAgent parent={subjectsPath} loading={<InsideLoading />}>
      {(agent, offline) => {
        const group = themeGroups(agent.themes, agent.subjects).themes.find((item) => item.theme.id === themeId);
        if (!group) return <NotHere title={t("personalAgent.theme.notFound")} />;
        return <OpenTheme key={themeId} agent={agent} group={group} offline={offline} />;
      }}
    </WithAgent>
  );
}
