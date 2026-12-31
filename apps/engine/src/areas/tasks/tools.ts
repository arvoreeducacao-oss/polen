import { z } from "zod";
import { CreateTaskBody, nextRunAfter, type Conversation, type Task } from "@polen/shared";
import type { ApprovalService } from "../../approvals/service.ts";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import type { ProviderTool } from "../../providers/types.ts";
import { localMoment, scheduleInEnglish, scheduleParams } from "./describe.ts";
import { TaskError, type TaskPerson, type TaskService } from "./service.ts";

export const taskToolNames = { schedule: "schedule_task", list: "list_tasks", cancel: "cancel_task" } as const;

const Time = z.string().describe("Local time on a 24 hour clock, HH:MM, like 09:00 or 18:30.");

const ScheduleInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("once"),
    date: z.string().describe("Local date, YYYY-MM-DD."),
    time: Time,
  }),
  z.object({ kind: z.literal("daily"), time: Time }),
  z.object({ kind: z.literal("weekdays").describe("Monday to Friday."), time: Time }),
  z.object({
    kind: z.literal("weekly"),
    days: z.array(z.number().int()).describe("Weekdays, 0 is Sunday, 1 is Monday, up to 6 for Saturday."),
    time: Time,
  }),
  z.object({
    kind: z.literal("monthly"),
    day: z.number().int().describe("Day of the month, 1 to 31. Shorter months use their last day."),
    time: Time,
  }),
]);

const ScheduleTaskInput = z.object({
  title: z.string().describe("A short name for the task, like Monday sales digest."),
  prompt: z
    .string()
    .describe(
      "What to do on each run, written as a complete request that works on its own, without this conversation.",
    ),
  schedule: ScheduleInput,
  delivery: z
    .enum(["new_conversation", "this_conversation"])
    .optional()
    .describe("new_conversation starts a fresh chat for each run. this_conversation adds each run to this chat."),
  web_search: z.boolean().optional().describe("Let each run search the web."),
});

const CancelTaskInput = z.object({ task_id: z.string().describe("The task id from list_tasks.") });

function definition(name: string, description: string, schema: z.ZodObject): ProviderTool {
  const {
    $schema: _schema,
    type: _type,
    ...inputSchema
  } = z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>;
  return { name, description, inputSchema };
}

function invalid(error: z.ZodError): string {
  const issues = error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
    .join("; ");
  return `Invalid input. ${issues}`;
}

function summary(task: Task) {
  return {
    id: task.id,
    title: task.title,
    schedule: task.schedule,
    timeZone: task.timeZone,
    status: task.status,
    nextRunAt: task.nextRunAt,
    lastRun: task.lastRun ? { status: task.lastRun.status, startedAt: task.lastRun.startedAt } : null,
  };
}

export function taskInstructions(person: TaskPerson): string {
  return [
    `The person can schedule tasks. When they ask for something to happen later or on a repeating schedule (for example "every Monday at 9, summarize the week"), call ${taskToolNames.schedule} once, with a prompt that works on its own. The person confirms it in a card before it exists.`,
    `Use ${taskToolNames.list} to see their tasks and ${taskToolNames.cancel} to remove one.`,
    `The person's time zone is ${person.timeZone}; the current time there comes at the end of the latest message.`,
  ].join(" ");
}

export function taskContext(person: TaskPerson, now: number): string {
  return `<clock>In the person's time zone (${person.timeZone}) it is now ${localMoment(now, person.timeZone, "en")}.</clock>`;
}

export function taskTools(options: {
  service: TaskService;
  approvals: ApprovalService;
  conversation: Conversation;
  person: TaskPerson;
  now: () => number;
}): ToolHandler[] {
  const { service, approvals, conversation, person, now } = options;

  const schedule: ToolHandler = {
    definition: definition(
      taskToolNames.schedule,
      "Schedule a prompt to run later, once or on a repeating schedule, in the person's time zone. Each run uses this chat's model and project. The person approves the task before it is created.",
      ScheduleTaskInput,
    ),
    run: async (input, context) => {
      const parsedInput = ScheduleTaskInput.safeParse(input);
      if (!parsedInput.success) return { output: invalid(parsedInput.error), isError: true };
      const sameConversation = parsedInput.data.delivery === "this_conversation";
      const body = CreateTaskBody.safeParse({
        title: parsedInput.data.title,
        prompt: parsedInput.data.prompt,
        schedule: parsedInput.data.schedule,
        timeZone: person.timeZone,
        model: conversation.model,
        effort: conversation.effort,
        projectId: conversation.projectId,
        tools: { webSearch: parsedInput.data.web_search ?? false, research: false },
        delivery: sameConversation ? "same_conversation" : "new_conversation",
        conversationId: sameConversation ? conversation.id : null,
      });
      if (!body.success) return { output: invalid(body.error), isError: true };
      const first = nextRunAfter(body.data.schedule, body.data.timeZone, now());
      if (first === null)
        return { output: "That time already passed. Ask the person for a time in the future.", isError: true };
      const when = scheduleParams(body.data.schedule, person.locale);
      const decision = await approvals.request(
        {
          conversationId: context.conversationId,
          messageId: null,
          kind: "tool",
          title: `Schedule "${body.data.title}" ${scheduleInEnglish(body.data.schedule)}`,
          message: {
            key: `tasks.approval.${body.data.schedule.kind}`,
            params: { ...when, title: body.data.title },
          },
          detail: body.data.prompt,
          source: body.data.timeZone,
          scopeKey: taskToolNames.schedule,
          label: taskToolNames.schedule,
        },
        context.signal,
      );
      if (decision === "deny")
        return { output: "The person did not approve this task. Ask what to change.", isError: true };
      try {
        const task = await service.create(body.data);
        return {
          output: JSON.stringify({
            task: summary(task),
            firstRun: task.nextRunAt ? localMoment(Date.parse(task.nextRunAt), task.timeZone, "en") : null,
            message:
              "The task is scheduled. Tell the person in one sentence when it first runs, and that Tasks in the sidebar lists, pauses and edits it.",
          }),
          isError: false,
        };
      } catch (error) {
        const code = error instanceof TaskError ? error.code : "unknown";
        return { output: `The task could not be created (${code}).`, isError: true };
      }
    },
  };

  const list: ToolHandler = {
    definition: definition(
      taskToolNames.list,
      "List the person's scheduled tasks with their schedule, status and next run.",
      z.object({}),
    ),
    run: async () => ({ output: JSON.stringify({ tasks: (await service.list()).map(summary) }), isError: false }),
  };

  const cancel: ToolHandler = {
    definition: definition(
      taskToolNames.cancel,
      "Delete one of the person's scheduled tasks. The person approves it first. Conversations from earlier runs stay.",
      CancelTaskInput,
    ),
    run: async (input, context) => {
      const parsed = CancelTaskInput.safeParse(input);
      if (!parsed.success) return { output: invalid(parsed.error), isError: true };
      const task = (await service.list()).find((candidate) => candidate.id === parsed.data.task_id);
      if (!task) return { output: `No task ${parsed.data.task_id}. Call ${taskToolNames.list} first.`, isError: true };
      const decision = await approvals.request(
        {
          conversationId: context.conversationId,
          messageId: null,
          kind: "tool",
          title: `Delete the task "${task.title}"`,
          message: { key: "tasks.approval.cancel", params: { title: task.title } },
          detail: task.prompt,
          source: task.timeZone,
          scopeKey: taskToolNames.cancel,
          label: taskToolNames.cancel,
        },
        context.signal,
      );
      if (decision === "deny") return { output: "The person kept the task.", isError: true };
      await service.remove(task.id);
      return { output: JSON.stringify({ deleted: task.id, message: "The task is deleted." }), isError: false };
    },
  };

  return [schedule, list, cancel];
}
