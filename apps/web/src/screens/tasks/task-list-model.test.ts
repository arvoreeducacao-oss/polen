import { describe, expect, it } from "vitest";
import {
  PersonalAgentState,
  Task,
  defaultAgentSchedule,
  maxTaskRequestChars,
  type AgentSubject,
  type AgentSuggestion,
} from "@polen/shared";
import { filterTasks, noTheme, requestTitle, taskList, taskViewOf, withDismissed } from "./task-list-model.ts";

const at = "2026-12-18T12:00:00.000Z";
const now = new Date("2026-12-18T15:00:00.000Z");

const theme = (id: string, name: string) => ({
  id,
  conversationId: `conv_${id}`,
  name,
  emoji: "🎪",
  instructions: "",
  position: 0,
  createdAt: at,
  updatedAt: at,
});

const subject = (id: string, rest: Partial<AgentSubject> = {}) => ({
  id,
  conversationId: `conv_${id}`,
  title: id,
  icon: "mail",
  state: "waiting",
  statusLine: "",
  sources: [],
  people: [],
  waitingApprovals: 0,
  themeId: null,
  createdAt: at,
  updatedAt: at,
  doneAt: null,
  ...rest,
});

const suggestion = (id: string, rest: Partial<AgentSuggestion> = {}): AgentSuggestion => ({
  id,
  title: id,
  reason: "No answer since Tuesday.",
  subjectId: null,
  themeId: null,
  createdAt: at,
  ...rest,
});

function agentWith(rest: Record<string, unknown>): PersonalAgentState {
  return PersonalAgentState.parse({
    status: "on",
    schedule: defaultAgentSchedule,
    timeZone: "UTC",
    homeConversationId: "conv_home",
    capMicros: 1,
    spentMicros: 0,
    overCap: false,
    subjects: [],
    done: [],
    now: [],
    upcoming: [],
    ...rest,
  });
}

function taskWith(id: string, rest: Record<string, unknown> = {}): Task {
  return Task.parse({
    id,
    title: id,
    prompt: "Sum up the week",
    schedule: { kind: "daily", time: "09:00" },
    timeZone: "UTC",
    model: null,
    effort: null,
    projectId: null,
    tools: {},
    delivery: "new_conversation",
    conversationId: null,
    status: "active",
    nextRunAt: "2026-12-19T09:00:00.000Z",
    lastRun: null,
    createdAt: at,
    updatedAt: at,
    ...rest,
  });
}

const waitingRun = (conversationId: string) => ({
  id: "run_1",
  taskId: "task",
  conversationId,
  trigger: "schedule",
  scheduledFor: at,
  startedAt: at,
  finishedAt: null,
  status: "waiting_approval",
  errorCode: null,
  summary: null,
});

describe("task list", () => {
  it("puts each thing in one group, with the theme of its conversation", () => {
    const agent = agentWith({
      themes: [theme("fair", "Fair")],
      subjects: [
        subject("contract", { state: "needs_you", themeId: "fair", statusLine: "reply ready" }),
        subject("hotel"),
        subject("budget", { state: "working", themeId: "fair" }),
        subject("minutes", { state: "done", doneAt: at }),
      ],
      suggestions: [suggestion("chase", { themeId: "fair" })],
      now: [
        {
          conversationId: "conv_budget",
          subjectId: "budget",
          title: "Budget",
          step: null,
          done: null,
          total: null,
          startedAt: at,
        },
      ],
    });
    const list = taskList(
      agent,
      [
        taskWith("paused", { status: "paused", nextRunAt: null }),
        taskWith("stock", { conversationId: "conv_fair", delivery: "same_conversation" }),
      ],
      now,
    );
    expect(list.waiting.map((item) => [item.title, item.line, item.theme?.name])).toEqual([
      ["contract", "reply ready", "Fair"],
    ]);
    expect(list.suggested.map((item) => [item.suggestion.id, item.theme?.name])).toEqual([["chase", "Fair"]]);
    expect(list.moving.map((item) => [item.subject.id, item.running])).toEqual([
      ["budget", true],
      ["hotel", false],
    ]);
    expect(list.scheduled.map((item) => [item.task.id, item.theme?.name])).toEqual([
      ["stock", "Fair"],
      ["paused", undefined],
    ]);
    expect(list.done.map((item) => item.id)).toEqual(["minutes"]);
  });

  it("counts a scheduled run that waits for the person, once", () => {
    const agent = agentWith({ subjects: [subject("contract", { state: "needs_you" })] });
    const list = taskList(
      agent,
      [
        taskWith("inside", { lastRun: waitingRun("conv_contract") }),
        taskWith("alone", { lastRun: waitingRun("conv_other") }),
      ],
      now,
    );
    expect(list.waiting.map((item) => [item.title, item.to])).toEqual([
      ["contract", "/agents/me/subjects/contract"],
      ["alone", "/c/conv_other"],
    ]);
  });

  it("works without the agent", () => {
    const list = taskList(null, [taskWith("stock")], now);
    expect(list.scheduled).toHaveLength(1);
    expect([list.waiting, list.suggested, list.moving, list.done]).toEqual([[], [], [], []]);
  });

  it("filters by theme and by words, ignoring accents", () => {
    const agent = agentWith({
      themes: [theme("fair", "Fair")],
      subjects: [subject("Orçamento", { themeId: "fair" }), subject("Hotel")],
    });
    const list = taskList(agent, [taskWith("stock")], now);
    const titles = (filter: Parameters<typeof filterTasks>[1]) => {
      const kept = filterTasks(list, filter, agent);
      return [...kept.moving.map((item) => item.subject.title), ...kept.scheduled.map((item) => item.task.title)];
    };
    expect(titles({ theme: "fair", text: "" })).toEqual(["Orçamento"]);
    expect(titles({ theme: noTheme, text: "" })).toEqual(["Hotel", "stock"]);
    expect(titles({ theme: null, text: "orcam" })).toEqual(["Orçamento"]);
    expect(titles({ theme: null, text: "week" })).toEqual(["stock"]);
  });

  it("keeps a dismissed suggestion in its place until the person leaves, even when the list has not caught up", () => {
    const items = ["a", "b", "c"].map((id) => ({ suggestion: suggestion(id), theme: null }));
    const [a, b, c] = items;
    if (!a || !b || !c) throw new Error("missing");
    const gone = [{ item: b, index: 1 }];
    const shown = (current: typeof items) =>
      withDismissed(current, gone).map((row) => [row.item.suggestion.id, row.dismissed]);
    const expected = [
      ["a", false],
      ["b", true],
      ["c", false],
    ];
    expect(shown(items)).toEqual(expected);
    expect(shown([a, c])).toEqual(expected);
  });

  it("names a request by its first line", () => {
    expect(requestTitle("  Every Friday, sum up the week\nand the fair")).toBe("Every Friday, sum up the week");
    const long = requestTitle("word ".repeat(maxTaskRequestChars / 5));
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith("word…")).toBe(true);
  });

  it("opens on everything when the address says nothing known", () => {
    expect(taskViewOf("scheduled")).toBe("scheduled");
    expect(taskViewOf("other")).toBe("all");
    expect(taskViewOf(null)).toBe("all");
  });
});
