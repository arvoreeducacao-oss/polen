import {
  agentWakeReason,
  nextRunAfter,
  type Task,
  type TaskDelivery,
  type TaskRun,
  type TaskSchedule,
} from "@polen/shared";
import type { RunStartListener, TaskExecutor } from "./executor.ts";
import type { TaskScheduler } from "./scheduler.ts";
import type { TaskStore } from "./store.ts";

export type AgentTaskSpec = { title: string; prompt: string; schedule: TaskSchedule; delivery?: TaskDelivery };

type AgentTaskPlan = { conversationId: string; timeZone: string; paused: boolean };

export type AgentTaskControl = {
  replace: (input: {
    conversationId: string;
    timeZone: string;
    runs: AgentTaskSpec[];
    paused: boolean;
  }) => Promise<Task[]>;
  ensure: (input: AgentTaskPlan & { run: AgentTaskSpec }) => Promise<Task>;
  add: (input: Omit<AgentTaskPlan, "paused"> & { run: AgentTaskSpec }) => Promise<Task>;
  list: () => Promise<Task[]>;
  runNow: (taskId: string) => Promise<TaskRun>;
  onRunStart: (listener: RunStartListener) => void;
  isRunning: (taskId: string) => boolean;
  scheduledIn: (conversationIds: string[]) => Promise<Task[]>;
};

export function agentTaskControl(options: {
  store: TaskStore;
  executor: TaskExecutor;
  scheduler: TaskScheduler;
  now: () => number;
}): AgentTaskControl {
  const { store, executor, scheduler, now } = options;
  const isoNow = () => new Date(now()).toISOString();
  const create = async (run: AgentTaskSpec, plan: AgentTaskPlan): Promise<Task> => {
    const next = plan.paused ? null : nextRunAfter(run.schedule, plan.timeZone, now());
    const delivery = run.delivery ?? "same_conversation";
    const task = await store.create(
      {
        title: run.title,
        prompt: run.prompt,
        schedule: run.schedule,
        timeZone: plan.timeZone,
        model: null,
        effort: null,
        projectId: null,
        tools: { webSearch: false, research: false },
        delivery,
        conversationId: delivery === "same_conversation" ? plan.conversationId : null,
      },
      { nextRunAt: next === null ? null : new Date(next).toISOString(), now: isoNow(), owner: "agent" },
    );
    if (plan.paused) await store.update(task.id, { status: "paused", nextRunAt: null }, isoNow());
    return (await store.get(task.id, "agent")) ?? task;
  };
  return {
    replace: async ({ runs, ...plan }) => {
      for (const task of await store.list("agent")) {
        const planned = task.nextRunAt !== null && agentWakeReason(task.prompt) !== null;
        if (!planned || plan.paused) await store.remove(task.id, isoNow());
      }
      const created: Task[] = [];
      for (const run of runs) created.push(await create(run, plan));
      scheduler.wake();
      return created;
    },
    ensure: async ({ run, ...plan }) => {
      const existing = (await store.list("agent")).find((task) => task.prompt === run.prompt);
      if (existing) return existing;
      const created = await create(run, plan);
      scheduler.wake();
      return created;
    },
    add: async ({ run, ...plan }) => {
      const created = await create(run, { ...plan, paused: false });
      scheduler.wake();
      return created;
    },
    list: () => store.list("agent"),
    runNow: async (taskId) => {
      const task = await store.get(taskId, "agent");
      if (!task) throw new Error("agent_task_missing");
      return executor.start(task, "manual", isoNow());
    },
    isRunning: (taskId) => executor.isRunning(taskId),
    onRunStart: (listener) =>
      executor.onRunStart(async (task, conversationId) => {
        if (task.owner === "agent") await listener(task, conversationId);
      }),
    scheduledIn: async (conversationIds) => {
      const wanted = new Set(conversationIds);
      return (await store.list("person")).filter(
        (task) => task.status === "active" && task.conversationId !== null && wanted.has(task.conversationId),
      );
    },
  };
}
