import type { AgentSubject, AgentTheme, AgentUpcoming, PersonalAgentState } from "@polen/shared";
import { subjectGroups, themeGroups } from "../../screens/agents/personal/model.ts";
import { titleMatches } from "../search/groups.ts";

export type SubjectSection = {
  id: string;
  kind: "needs" | "moving" | "theme" | "loose";
  theme: AgentTheme | null;
  subjects: AgentSubject[];
  waiting: number;
};

export function openSections(subjects: AgentSubject[], themes: AgentTheme[]): SubjectSection[] {
  const { needsYou, moving } = subjectGroups(subjects);
  const plain = (kind: "needs" | "moving" | "loose", own: AgentSubject[]): SubjectSection[] =>
    own.length > 0 ? [{ id: kind, kind, theme: null, subjects: own, waiting: 0 }] : [];
  const needs = plain("needs", needsYou);
  if (themes.length === 0) return [...needs, ...plain("moving", moving)];
  const shownAbove = new Set(needsYou.map((subject) => subject.id));
  const below = (own: AgentSubject[]) => own.filter((subject) => !shownAbove.has(subject.id));
  const grouped = themeGroups(themes, subjects);
  return [
    ...needs,
    ...grouped.themes.map(({ theme, subjects: own, waiting }): SubjectSection => ({
      id: theme.id,
      kind: "theme",
      theme,
      subjects: below(own),
      waiting,
    })),
    ...plain("loose", below(grouped.loose)),
  ];
}

export function foundSubjects(agent: Pick<PersonalAgentState, "subjects" | "themes">, query: string): AgentSubject[] {
  if (!query.trim()) return [];
  const themes = new Map(agent.themes.map((theme) => [theme.id, theme.name]));
  return agent.subjects
    .filter((subject) => {
      const theme = subject.themeId ? themes.get(subject.themeId) : undefined;
      const words = [subject.title, subject.statusLine, theme, ...subject.people.map((person) => person.name)];
      return titleMatches(words.filter(Boolean).join(" "), query);
    })
    .sort(
      (a, b) =>
        Number(a.state === "done") - Number(b.state === "done") ||
        Number(titleMatches(b.title, query)) - Number(titleMatches(a.title, query)) ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
}

export function nextBySubject(upcoming: AgentUpcoming[]): ReadonlyMap<string, AgentUpcoming> {
  const next = new Map<string, AgentUpcoming>();
  for (const item of upcoming) {
    if (item.subjectId === null) continue;
    const known = next.get(item.subjectId);
    if (!known || item.at < known.at) next.set(item.subjectId, item);
  }
  return next;
}

export function withSubjectState(
  agent: PersonalAgentState,
  subjectId: string,
  state: AgentSubject["state"],
  at: string,
): PersonalAgentState {
  return {
    ...agent,
    subjects: agent.subjects.map((subject) =>
      subject.id === subjectId ? { ...subject, state, doneAt: state === "done" ? at : null } : subject,
    ),
  };
}
