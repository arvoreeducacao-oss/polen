import { agentSubjectLink, type AgentNow, type AgentSubject, type PersonalAgentState } from "@polen/shared";
import { subjectStatus, type SubjectStatus, type SubjectTone } from "../../screens/agents/personal/model.ts";
import { livePath } from "./paths.ts";

export type Glance = {
  tone: SubjectTone;
  label: SubjectStatus["label"];
  line: string | null;
  progress: { done: number; total: number } | null;
};

export type StripCard = Glance & { id: string; to: string; title: string; emoji: string | null };

const order: Record<SubjectTone, number> = { busy: 0, need: 1, plain: 2, done: 3 };

function liveLine(now: AgentNow | undefined, title: string): Pick<StripCard, "line" | "progress"> {
  if (!now) return { line: null, progress: null };
  const said = now.step || (now.title === title ? null : now.title) || null;
  return { line: said, progress: now.total ? { done: now.done ?? 0, total: now.total } : null };
}

export function subjectGlance(subject: AgentSubject, now: AgentNow | undefined): Glance {
  const { tone, label, statusLine } = subjectStatus(subject, now !== undefined);
  if (tone === "busy") return { tone, label, ...liveLine(now, subject.title) };
  return { tone, label, line: statusLine, progress: null };
}

export function workGlance(now: AgentNow, name: string): Glance {
  return { tone: "busy", label: "personalAgent.state.working", ...liveLine(now, name) };
}

export function workName(
  agent: Pick<PersonalAgentState, "subjects" | "themes">,
  conversationId: string,
): string | null {
  const subject = agent.subjects.find((item) => item.conversationId === conversationId);
  if (subject) return subject.title;
  return agent.themes.find((item) => item.conversationId === conversationId)?.name ?? null;
}

export function nowByConversation(now: AgentNow[]): ReadonlyMap<string, AgentNow> {
  return new Map(now.map((item) => [item.conversationId, item]));
}

export function openSubjects(agent: Pick<PersonalAgentState, "subjects">): number {
  return agent.subjects.filter((subject) => subject.state !== "done").length;
}

export function stripCards(agent: Pick<PersonalAgentState, "subjects" | "themes" | "now">): StripCard[] {
  const nowIn = nowByConversation(agent.now);
  const subjects = agent.subjects
    .filter((subject) => subject.state !== "done")
    .map((subject) => {
      const glance = subjectGlance(subject, nowIn.get(subject.conversationId));
      const card: StripCard = {
        id: subject.id,
        to: glance.tone === "busy" ? livePath(subject.conversationId) : agentSubjectLink(subject.id),
        title: subject.title,
        emoji: null,
        ...glance,
        line: glance.tone === "need" ? null : glance.line,
      };
      return { card, at: subject.updatedAt };
    });
  const themes = agent.themes.flatMap((theme) => {
    const now = nowIn.get(theme.conversationId);
    if (!now) return [];
    const card: StripCard = {
      id: theme.id,
      to: livePath(theme.conversationId),
      title: theme.name,
      emoji: theme.emoji,
      ...workGlance(now, theme.name),
    };
    return [{ card, at: now.startedAt }];
  });
  return [...subjects, ...themes]
    .sort((a, b) => order[a.card.tone] - order[b.card.tone] || b.at.localeCompare(a.at))
    .map(({ card }) => card);
}
