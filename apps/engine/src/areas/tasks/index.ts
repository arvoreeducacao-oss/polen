import type { AreaContext, AreaModule } from "../context.ts";
import { agentTaskControl, type AgentTaskControl } from "./agent-tasks.ts";
import { TaskExecutor } from "./executor.ts";
import { scheduledRunInstructions } from "./instructions.ts";
import { TaskNotifier, type TaskNotificationListener } from "./notifier.ts";
import { taskRoutes } from "./routes.ts";
import { TaskScheduler } from "./scheduler.ts";
import { TaskService, type TaskPerson } from "./service.ts";
import { TaskStore } from "./store.ts";
import { taskContext, taskInstructions, taskTools } from "./tools.ts";

export type TasksOptions = { now?: () => number; start?: boolean };

export type TasksModule = AreaModule & {
  onNotification: (listener: TaskNotificationListener) => () => void;
  tick: () => Promise<void>;
  start: () => void;
  nextRunAt: () => Promise<string | null>;
  busy: () => boolean;
  person: () => Promise<TaskPerson>;
  agent: AgentTaskControl;
};

export async function registerTasks(context: AreaContext, options: TasksOptions = {}): Promise<TasksModule> {
  const now = options.now ?? Date.now;
  const store = new TaskStore(context.db);
  await store.interruptLeftovers(new Date(now()).toISOString());
  const notifier = new TaskNotifier();
  const executor = new TaskExecutor({
    store,
    chat: context.chat,
    repository: context.repository,
    hub: context.hub,
    approvals: context.approvals,
    notifier,
    now,
  });
  const scheduler = new TaskScheduler({ store, executor, now });
  const service = new TaskService({
    store,
    executor,
    scheduler,
    repository: context.repository,
    connections: context.connections,
    settings: context.settings,
    now,
  });
  return {
    routes: [{ path: "/tasks", app: taskRoutes(service) }],
    contributors: [
      async (conversationId) => {
        const task = executor.runningIn(conversationId);
        if (task && task.owner === "person") return { instructions: [scheduledRunInstructions(task)], tools: [] };
        const conversation = await context.repository.getConversation(conversationId);
        if (!conversation || conversation.kind !== "chat" || conversation.incognito)
          return { instructions: [], tools: [] };
        const person = await service.person();
        return {
          instructions: [taskInstructions(person)],
          context: [taskContext(person, now())],
          tools: taskTools({ service, approvals: context.approvals, conversation, person, now }),
        };
      },
    ],
    onNotification: (listener) => notifier.on(listener),
    tick: () => scheduler.tick(),
    start: () => scheduler.start(),
    nextRunAt: () => store.earliestNextRun(),
    busy: () => executor.hasActiveRuns(),
    person: () => service.person(),
    agent: agentTaskControl({ store, executor, scheduler, now }),
    close: () => {
      scheduler.stop();
      executor.close();
    },
  };
}
