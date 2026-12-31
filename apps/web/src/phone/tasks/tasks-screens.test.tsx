import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import {
  defaultAgentCallChoices,
  defaultAgentSchedule,
  type AgentSubject,
  type PersonalAgentState,
  type Task,
  type TaskRun,
} from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { personalAgentKeys } from "../../screens/agents/personal/api.ts";
import { taskKeys } from "../../screens/tasks/api.ts";
import { PhoneEditTaskScreen, PhoneNewTaskScreen, shownDate } from "./edit-task-screen.tsx";
import { editTaskPath, newTaskPath, taskPath, taskViewPath } from "./paths.ts";
import { PhoneTaskScreen } from "./task-screen.tsx";
import { PhoneTasksScreen } from "./tasks-screen.tsx";

const at = "2026-03-02T08:30:00.000Z";

const run: TaskRun = {
  id: "run_1",
  taskId: "task_week",
  conversationId: "chat_run",
  trigger: "schedule",
  scheduledFor: at,
  startedAt: at,
  finishedAt: at,
  status: "error",
  errorCode: "limit_reached",
  summary: null,
};

const week = {
  id: "task_week",
  title: "Weekly summary",
  prompt: "Sum up what the team delivered",
  schedule: { kind: "weekly", time: "08:30", days: [1] },
  timeZone: "UTC",
  model: null,
  effort: null,
  projectId: null,
  tools: { webSearch: true, research: false },
  delivery: "new_conversation",
  conversationId: null,
  status: "active",
  owner: "person",
  nextRunAt: "2026-03-09T08:30:00.000Z",
  lastRun: run,
  createdAt: at,
  updatedAt: at,
} as Task;

const subject = (id: string, change: Partial<AgentSubject>): AgentSubject => ({
  id,
  conversationId: `chat_${id}`,
  title: id,
  icon: "task",
  state: "working",
  statusLine: "",
  sources: [],
  people: [],
  waitingApprovals: 0,
  themeId: null,
  createdAt: at,
  updatedAt: at,
  doneAt: null,
  ...change,
});

const agent: PersonalAgentState = {
  status: "on",
  schedule: { ...defaultAgentSchedule, everyHours: 2 },
  wakeOnEvents: false,
  calls: defaultAgentCallChoices,
  timeZone: "UTC",
  homeConversationId: "home",
  capMicros: 5_000_000,
  spentMicros: 0,
  postsAlone: [],
  overCap: false,
  subjects: [
    subject("hotel", { title: "Pick the hotel", state: "needs_you", statusLine: "Three left" }),
    subject("flights", { title: "Compare flights", statusLine: "Step 3 of 5" }),
  ],
  themes: [],
  themeProposal: null,
  suggestions: [
    {
      id: "s1",
      title: "Chase the floor plan",
      reason: "Agreed for yesterday",
      subjectId: null,
      themeId: null,
      createdAt: at,
    },
  ],
  done: [],
  now: [],
  upcoming: [],
};

function render(path: string, tasks: Task[] = [week], state: Partial<PersonalAgentState> = {}): string {
  const client = new QueryClient();
  client.setQueryData(taskKeys.list, tasks);
  client.setQueryData(taskKeys.runs(week.id), [run]);
  client.setQueryData(personalAgentKeys.state, { ...agent, ...state });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider locale="en">
          <Routes>
            <Route path="tasks" element={<PhoneTasksScreen />} />
            <Route path="tasks/new" element={<PhoneNewTaskScreen />} />
            <Route path="tasks/:taskId" element={<PhoneTaskScreen />} />
            <Route path="tasks/:taskId/edit" element={<PhoneEditTaskScreen />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the tasks on the phone", () => {
  it("shows what needs the person first, then what moves, what is suggested and what is scheduled", () => {
    const html = render(taskViewPath("all"));
    const places = ["Pick the hotel", "Compare flights", "Chase the floor plan", "Weekly summary"].map((title) =>
      html.indexOf(title),
    );
    expect(places.every((place) => place > 0)).toBe(true);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
    expect(html).toContain('aria-label="Start: Chase the floor plan"');
    expect(html).toContain('aria-label="Dismiss: Chase the floor plan"');
  });

  it("switches a scheduled task on the list, and says why the last run failed", () => {
    const html = render(taskViewPath("scheduled"));
    expect(html).toContain(`href="${taskPath(week.id)}"`);
    expect(html).toMatch(/role="switch" aria-checked="true" aria-label="Weekly summary is on"/);
    expect(html).toContain("The plan reached its limit.");
    expect(html).not.toContain("Pick the hotel");
  });

  it("offers a new task when there is nothing", () => {
    const html = render(taskViewPath("all"), [], { subjects: [], suggestions: [] });
    expect(html).toContain("No tasks yet");
    expect(html).toContain(`href="${newTaskPath}"`);
    expect(html).toContain("Check now");
  });

  it("shows only the scheduled tasks when there is no agent", () => {
    const html = render(taskViewPath("all"), [week], { status: "off" });
    expect(html).toContain("Weekly summary");
    expect(html).not.toContain('role="radiogroup"');
  });

  it("opens a task with its schedule, its switch and the runs it had", () => {
    const html = render(taskPath(week.id));
    expect(html).toContain("<h1");
    expect(html).toContain("Weekly (Monday) at 08:30");
    expect(html).toContain("New chat");
    expect(html).toContain("Run now");
    expect(html).toContain('href="/c/chat_run"');
    expect(html).toContain(`href="${editTaskPath(week.id)}"`);
  });

  it("says when a task is gone", () => {
    expect(render(taskPath("task_other"))).toContain("This task is not here anymore");
  });

  it("starts a new task empty, and does not create it before it has a name and a request", () => {
    const html = render(newTaskPath);
    expect(html).toMatch(/<button type="submit"[^>]*disabled=""[^>]*>Create task/);
    expect(html).toContain('aria-label="Monday"');
    expect(html).not.toContain("Day of the month");
  });

  it("edits a task with what it has", () => {
    const html = render(editTaskPath(week.id));
    expect(html).toContain('value="Weekly summary"');
    expect(html).toContain("Sum up what the team delivered");
    expect(html).toMatch(/role="switch" aria-checked="true"/);
  });

  it("writes the date of a task that runs once as people read it", () => {
    expect(shownDate("2026-03-02", "en")).toBe("Mar 2, 2026");
    expect(shownDate("", "en")).toBe("");
  });
});
