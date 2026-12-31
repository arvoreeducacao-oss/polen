import {
  agentSubjectLink,
  type AgentSubject,
  type AgentSuggestion,
  type AgentTheme,
  type PersonalAgentState,
  type Task,
} from "@polen/shared";
import { runningConversations, subjectGroups } from "../agents/personal/model.ts";

export const taskViews = ["all", "suggested", "scheduled"] as const;
export type TaskView = (typeof taskViews)[number];

export function taskViewOf(value: string | null): TaskView {
  return taskViews.find((view) => view === value) ?? "all";
}

export type TaskFilter = { theme: string | null; text: string };
export const noTheme = "none";

type Placed = { theme: AgentTheme | null };
export type WaitingItem = Placed & { id: string; title: string; line: string | null; to: string };
export type MovingItem = Placed & { subject: AgentSubject; running: boolean };
export type SuggestedItem = Placed & { suggestion: AgentSuggestion };
export type ScheduledItem = Placed & { task: Task };

export type TaskList = {
  waiting: WaitingItem[];
  suggested: SuggestedItem[];
  moving: MovingItem[];
  scheduled: ScheduledItem[];
  done: AgentSubject[];
};

export function taskList(agent: PersonalAgentState | null, tasks: Task[], now: Date): TaskList {
  const themes = new Map((agent?.themes ?? []).map((theme) => [theme.id, theme]));
  const subjects = agent?.subjects ?? [];
  const themeOf = (id: string | null) => (id ? (themes.get(id) ?? null) : null);
  const byConversation = new Map<string, AgentTheme | null>([
    ...[...themes.values()].map((theme) => [theme.conversationId, theme] as const),
    ...subjects.map((subject) => [subject.conversationId, themeOf(subject.themeId)] as const),
  ]);
  const taskTheme = (task: Task) => (task.conversationId ? (byConversation.get(task.conversationId) ?? null) : null);
  const groups = subjectGroups(subjects, agent ? { now, timeZone: agent.timeZone } : undefined);
  const running = runningConversations(agent?.now ?? []);
  const waitingSubjects = groups.needsYou.map((subject) => ({
    id: subject.id,
    title: subject.title,
    line: subject.statusLine || null,
    to: agentSubjectLink(subject.id),
    theme: themeOf(subject.themeId),
  }));
  const listed = new Set(groups.needsYou.map((subject) => subject.conversationId));
  const waitingRuns = tasks.flatMap((task) => {
    const conversationId = task.lastRun?.status === "waiting_approval" ? task.lastRun.conversationId : null;
    if (!conversationId || listed.has(conversationId)) return [];
    return [{ id: task.id, title: task.title, line: null, to: `/c/${conversationId}`, theme: taskTheme(task) }];
  });
  return {
    waiting: [...waitingSubjects, ...waitingRuns],
    suggested: (agent?.suggestions ?? []).map((suggestion) => ({ suggestion, theme: themeOf(suggestion.themeId) })),
    moving: groups.moving
      .map((subject) => ({
        subject,
        running: running.has(subject.conversationId),
        theme: themeOf(subject.themeId),
      }))
      .sort((a, b) => Number(b.running) - Number(a.running)),
    scheduled: tasks
      .map((task) => ({ task, theme: taskTheme(task) }))
      .sort((a, b) => (a.task.nextRunAt ?? "9").localeCompare(b.task.nextRunAt ?? "9")),
    done: groups.done,
  };
}

function plain(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function filterTasks(list: TaskList, filter: TaskFilter, agent: PersonalAgentState | null): TaskList {
  const text = plain(filter.text.trim());
  const themes = new Set((agent?.themes ?? []).map((theme) => theme.id));
  const inTheme = (id: string | null) =>
    filter.theme === null || (filter.theme === noTheme ? !id || !themes.has(id) : id === filter.theme);
  const keep = (themeId: string | null, ...words: (string | null)[]) =>
    inTheme(themeId) && (!text || words.some((word) => word !== null && plain(word).includes(text)));
  return {
    waiting: list.waiting.filter((item) => keep(item.theme?.id ?? null, item.title, item.line)),
    suggested: list.suggested.filter((item) =>
      keep(item.theme?.id ?? null, item.suggestion.title, item.suggestion.reason),
    ),
    moving: list.moving.filter((item) => keep(item.theme?.id ?? null, item.subject.title, item.subject.statusLine)),
    scheduled: list.scheduled.filter((item) => keep(item.theme?.id ?? null, item.task.title, item.task.prompt)),
    done: list.done.filter((subject) => keep(subject.themeId, subject.title, subject.statusLine)),
  };
}

const requestTitleChars = 80;

export function requestTitle(request: string): string {
  const line = request.trim().split("\n")[0]?.trim() ?? "";
  if (line.length <= requestTitleChars) return line;
  const cut = line.slice(0, requestTitleChars - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > requestTitleChars / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export type DismissedSuggestion = { item: SuggestedItem; index: number };

export function withDismissed(
  suggested: SuggestedItem[],
  dismissed: DismissedSuggestion[],
): { item: SuggestedItem; dismissed: boolean }[] {
  const gone = new Set(dismissed.map((entry) => entry.item.suggestion.id));
  const rows = suggested.filter((item) => !gone.has(item.suggestion.id)).map((item) => ({ item, dismissed: false }));
  for (const entry of [...dismissed].sort((a, b) => a.index - b.index))
    rows.splice(Math.min(entry.index, rows.length), 0, { item: entry.item, dismissed: true });
  return rows;
}
