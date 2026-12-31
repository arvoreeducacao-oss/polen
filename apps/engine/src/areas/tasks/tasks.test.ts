import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { Task, TaskRun, type TaskNotification } from "@polen/shared";
import { createEngine, type Engine } from "../../app.ts";
import { testIdentity } from "../../auth/test-identity.ts";
import { openDatabase } from "../../db/client.ts";
import { connections } from "../../db/schema.ts";
import { MemoryKeyStore } from "../../keystore/key-store.ts";
import type { ProviderAdapter, ProviderEvent, ProviderRequest } from "../../providers/types.ts";
import { spendLimitsKey } from "../personalize/usage/service.ts";

const model = { connectionId: "con_northwind", modelId: "test-small" };

type Setup = {
  engine: Engine;
  call: (method: string, path: string, body?: unknown) => Promise<Response>;
  setClock: (iso: string) => void;
  notifications: TaskNotification[];
  prompts: string[];
  systems: string[];
  toolNames: string[][];
  close: () => void;
};

let current: Setup | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

async function setup(
  options: {
    clock?: string;
    reply?: (input: ProviderRequest) => AsyncGenerator<ProviderEvent>;
    database?: Awaited<ReturnType<typeof openDatabase>>;
  } = {},
): Promise<Setup> {
  const dataDir = mkdtempSync(join(tmpdir(), "polen-tasks-"));
  let clock = Date.parse(options.clock ?? "2026-11-30T11:59:00Z");
  const database = options.database ?? (await openDatabase({ memory: true }));
  const identity = testIdentity();
  const engine = await createEngine(
    { mode: "server", dataDir, host: "127.0.0.1", port: 4999, webDir: null, devOrigins: [], server: identity.server },
    {
      keys: new MemoryKeyStore(),
      database,
      cliEnv: { PATH: "" },
      identityKey: identity.key,
      tasks: { now: () => clock, start: false },
    },
  );
  await database.db
    .insert(connections)
    .values({
      id: model.connectionId,
      provider: "custom",
      kind: "api_key",
      label: "Northwind key",
      baseUrl: "http://127.0.0.1:1",
      account: null,
      status: "ready",
      errorCode: null,
      limitResetsAt: null,
      usageWindow: null,
      position: 0,
      modelsJson: JSON.stringify([
        {
          modelId: model.modelId,
          label: "Test small",
          contextTokens: null,
          supportsEffort: false,
          supportsImages: false,
          inputPerMillionUsd: null,
          outputPerMillionUsd: null,
        },
      ]),
      createdAt: "2026-11-01T00:00:00.000Z",
    })
    .onConflictDoNothing();
  const prompts: string[] = [];
  const systems: string[] = [];
  const toolNames: string[][] = [];
  const adapter: ProviderAdapter = {
    runsOwnTools: false,
    stream: (input) => {
      const last = input.turns[input.turns.length - 1];
      const text = last?.role === "user" ? last.blocks.find((block) => block.type === "text") : undefined;
      if (input.pendingRounds.length === 0 && text?.type === "text") prompts.push(text.text);
      systems.push(input.system);
      toolNames.push(input.tools.map((tool) => tool.name));
      if (options.reply) return options.reply(input);
      return (async function* () {
        yield { type: "text", text: "## Northwind\n\nNorthwind sold **42 plans** this week." } as ProviderEvent;
        yield { type: "stop", reason: "end" } as ProviderEvent;
      })();
    },
    listModels: async () => [],
    check: async () => ({ ok: true, account: null }),
  };
  engine.services.runner.addAdapterResolver(async () => adapter);
  const notifications: TaskNotification[] = [];
  engine.tasks.onNotification((notification) => {
    notifications.push(notification);
  });
  const call = async (method: string, path: string, body?: unknown) =>
    engine.app.request(`http://127.0.0.1:4999${path}`, {
      method,
      headers: { ...identity.headers(method, path), "x-polen": "1", "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const created: Setup = {
    engine,
    call,
    setClock: (iso) => {
      clock = Date.parse(iso);
    },
    notifications,
    prompts,
    systems,
    toolNames,
    close: () => {
      engine.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
  current = created;
  return created;
}

async function waitFor<T>(read: () => Promise<T | null | undefined | false>): Promise<T> {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const value = await read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("timed out");
}

async function createTask(call: Setup["call"], body: Record<string, unknown>) {
  const response = await call("POST", "/api/tasks", {
    title: "Weekly sales digest",
    prompt: "Summarize Northwind sales for the week",
    schedule: { kind: "weekly", days: [1], time: "09:00" },
    timeZone: "America/Sao_Paulo",
    model,
    ...body,
  });
  expect(response.status).toBe(201);
  return z.object({ task: Task }).parse(await response.json()).task;
}

async function runsOf(call: Setup["call"], taskId: string) {
  const response = await call("GET", `/api/tasks/${taskId}/runs`);
  return z.object({ runs: z.array(TaskRun) }).parse(await response.json()).runs;
}

async function finishedRuns(call: Setup["call"], taskId: string, count: number) {
  return waitFor(async () => {
    const runs = await runsOf(call, taskId);
    return runs.filter((run) => run.finishedAt).length >= count ? runs : null;
  });
}

describe("tasks", () => {
  it("creates a task with its next run in its time zone and refuses one in the past", async () => {
    const { call } = await setup({ clock: "2026-11-25T12:00:00Z" });
    const task = await createTask(call, {});
    expect(task.status).toBe("active");
    expect(task.nextRunAt).toBe("2026-11-30T12:00:00.000Z");
    const late = await call("POST", "/api/tasks", {
      title: "Too late",
      prompt: "Say hello",
      schedule: { kind: "once", date: "2026-11-01", time: "09:00" },
      timeZone: "America/Sao_Paulo",
    });
    expect(late.status).toBe(400);
    expect(await late.json()).toEqual({ error: "in_the_past" });
    const unknownModel = await call("POST", "/api/tasks", {
      title: "No such model",
      prompt: "Say hello",
      schedule: { kind: "daily", time: "09:00" },
      timeZone: "America/Sao_Paulo",
      model: { connectionId: "con_missing", modelId: "nope" },
    });
    expect(await unknownModel.json()).toEqual({ error: "no_connection" });
  });

  it("runs a due task in a new conversation, keeps the answer and advances the next run", async () => {
    const { engine, call, setClock, notifications, prompts, systems } = await setup({
      clock: "2026-11-25T12:00:00Z",
    });
    const task = await createTask(call, {});
    setClock("2026-11-30T12:00:10Z");
    await engine.tasks.tick();
    const [run] = await finishedRuns(call, task.id, 1);
    expect(run?.status).toBe("done");
    expect(run?.trigger).toBe("schedule");
    expect(run?.summary).toBe("Northwind Northwind sold 42 plans this week.");
    expect(prompts).toEqual(["Summarize Northwind sales for the week"]);
    expect(systems[0]).toContain('scheduled run of the task "Weekly sales digest"');
    const conversation = (await (await call("GET", `/api/conversations/${run?.conversationId}`)).json()) as {
      conversation: { title: string };
    };
    expect(conversation.conversation.title).toBe("Weekly sales digest");
    const marked = (await (await call("GET", "/api/tasks/conversations")).json()) as { conversations: unknown[] };
    expect(marked.conversations).toEqual([
      { conversationId: run?.conversationId, taskId: task.id, taskTitle: "Weekly sales digest" },
    ]);
    const updated = z.object({ task: Task }).parse(await (await call("GET", `/api/tasks/${task.id}`)).json()).task;
    expect(updated.nextRunAt).toBe("2026-12-07T12:00:00.000Z");
    expect(updated.lastRun?.id).toBe(run?.id);
    await waitFor(async () => notifications.length > 0);
    expect(notifications[0]).toMatchObject({
      kind: "task_run_finished",
      taskId: task.id,
      status: "done",
      path: `/c/${run?.conversationId}`,
    });
  });

  it("runs once to catch up after the computer was off for several runs", async () => {
    const { engine, call, setClock } = await setup({ clock: "2026-11-25T12:00:00Z" });
    const task = await createTask(call, { schedule: { kind: "daily", time: "09:00" } });
    setClock("2026-11-29T15:00:00Z");
    await engine.tasks.tick();
    await engine.tasks.tick();
    const runs = await finishedRuns(call, task.id, 1);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.trigger).toBe("catch_up");
    expect(runs[0]?.scheduledFor).toBe("2026-11-26T12:00:00.000Z");
    const updated = z.object({ task: Task }).parse(await (await call("GET", `/api/tasks/${task.id}`)).json()).task;
    expect(updated.nextRunAt).toBe("2026-11-30T12:00:00.000Z");
  });

  it("finishes a one time task after its run", async () => {
    const { engine, call, setClock } = await setup({ clock: "2026-11-25T12:00:00Z" });
    const task = await createTask(call, { schedule: { kind: "once", date: "2026-11-26", time: "08:00" } });
    setClock("2026-11-26T11:00:30Z");
    await engine.tasks.tick();
    await finishedRuns(call, task.id, 1);
    const updated = z.object({ task: Task }).parse(await (await call("GET", `/api/tasks/${task.id}`)).json()).task;
    expect(updated.status).toBe("finished");
    expect(updated.nextRunAt).toBeNull();
  });

  it("waits for an approval instead of running the action, and tells the host", async () => {
    let sent = false;
    const { engine, call, setClock, notifications } = await setup({
      clock: "2026-11-25T12:00:00Z",
      reply: (input) =>
        (async function* () {
          if (input.pendingRounds.length === 0) {
            yield {
              type: "tool_call",
              call: { id: "call_1", name: "send_report", input: { to: "team@northwind.example" } },
            } as ProviderEvent;
            yield { type: "stop", reason: "tool_calls" } as ProviderEvent;
            return;
          }
          yield { type: "text", text: "The report went out." } as ProviderEvent;
          yield { type: "stop", reason: "end" } as ProviderEvent;
        })(),
    });
    engine.services.chat.addContributor(async () => ({
      instructions: [],
      tools: [
        {
          definition: { name: "send_report", description: "Send the report", inputSchema: { type: "object" } },
          run: async (_input, context) => {
            const decision = await engine.services.approvals.request(
              {
                conversationId: context.conversationId,
                messageId: null,
                kind: "network",
                title: "Send the report to team@northwind.example",
                detail: "",
                source: "Northwind mail",
                scopeKey: "send_report",
              },
              context.signal,
            );
            if (decision === "deny") return { output: "Denied", isError: true };
            sent = true;
            return { output: "Sent", isError: false };
          },
        },
      ],
    }));
    const task = await createTask(call, { schedule: { kind: "daily", time: "09:00" } });
    setClock("2026-11-26T12:00:05Z");
    await engine.tasks.tick();
    const waiting = await waitFor(async () =>
      notifications.find((notification) => notification.kind === "task_run_needs_approval"),
    );
    expect(sent).toBe(false);
    expect(waiting.approvalId).toBeTruthy();
    const [run] = await runsOf(call, task.id);
    expect(run?.status).toBe("waiting_approval");
    await call("POST", `/api/approvals/${waiting.approvalId}`, { decision: "allow_once" });
    const [finished] = await finishedRuns(call, task.id, 1);
    expect(sent).toBe(true);
    expect(finished?.status).toBe("done");
    expect(finished?.summary).toBe("The report went out.");
  });

  it("stops at the spending limit like any other turn", async () => {
    const { engine, call, setClock } = await setup({ clock: "2026-11-25T12:00:00Z" });
    await engine.services.settings.write(spendLimitsKey, { monthlyMicros: 0, perConnection: {}, timeZone: "UTC" });
    const task = await createTask(call, { schedule: { kind: "daily", time: "09:00" } });
    setClock("2026-11-26T12:00:05Z");
    await engine.tasks.tick();
    const [run] = await finishedRuns(call, task.id, 1);
    expect(run?.status).toBe("error");
    expect(run?.errorCode).toBe("spend_limit");
  });

  it("continues the same conversation when the task asks for it", async () => {
    const { engine, call, setClock } = await setup({ clock: "2026-11-25T12:00:00Z" });
    const task = await createTask(call, { schedule: { kind: "daily", time: "09:00" }, delivery: "same_conversation" });
    setClock("2026-11-26T12:00:05Z");
    await engine.tasks.tick();
    await finishedRuns(call, task.id, 1);
    setClock("2026-11-27T12:00:05Z");
    await engine.tasks.tick();
    const runs = await finishedRuns(call, task.id, 2);
    expect(new Set(runs.map((run) => run.conversationId)).size).toBe(1);
    const conversation = (await (await call("GET", `/api/conversations/${runs[0]?.conversationId}`)).json()) as {
      messages: unknown[];
    };
    expect(conversation.messages).toHaveLength(4);
  });

  it("does not run a paused task, and resumes from now without catching up", async () => {
    const { engine, call, setClock } = await setup({ clock: "2026-11-25T12:00:00Z" });
    const task = await createTask(call, { schedule: { kind: "daily", time: "09:00" } });
    expect(await engine.tasks.nextRunAt()).toBe("2026-11-26T12:00:00.000Z");
    expect(engine.tasks.busy()).toBe(false);
    const paused = await call("PATCH", `/api/tasks/${task.id}`, { status: "paused" });
    expect(z.object({ task: Task }).parse(await paused.json()).task.nextRunAt).toBeNull();
    expect(await engine.tasks.nextRunAt()).toBeNull();
    setClock("2026-11-28T15:00:00Z");
    await engine.tasks.tick();
    expect(await runsOf(call, task.id)).toEqual([]);
    const resumed = await call("PATCH", `/api/tasks/${task.id}`, { status: "active" });
    expect(z.object({ task: Task }).parse(await resumed.json()).task.nextRunAt).toBe("2026-11-29T12:00:00.000Z");
    await engine.tasks.tick();
    expect(await runsOf(call, task.id)).toEqual([]);
  });

  it("runs now on request, and refuses a second run while one is open", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { call } = await setup({
      clock: "2026-11-25T12:00:00Z",
      reply: () =>
        (async function* () {
          await gate;
          yield { type: "text", text: "Done." } as ProviderEvent;
          yield { type: "stop", reason: "end" } as ProviderEvent;
        })(),
    });
    const task = await createTask(call, {});
    const first = await call("POST", `/api/tasks/${task.id}/run`);
    expect(first.status).toBe(202);
    expect(z.object({ run: TaskRun }).parse(await first.json()).run.trigger).toBe("manual");
    const second = await call("POST", `/api/tasks/${task.id}/run`);
    expect(second.status).toBe(409);
    release();
    const [run] = await finishedRuns(call, task.id, 1);
    expect(run?.status).toBe("done");
  });

  it("marks runs left open by a stopped engine as interrupted on the next start", async () => {
    const database = await openDatabase({ memory: true });
    const first = await setup({
      clock: "2026-11-25T12:00:00Z",
      database,
      reply: (input) =>
        (async function* () {
          await new Promise<void>((resolve) => input.signal.addEventListener("abort", () => resolve(), { once: true }));
          yield { type: "stop", reason: "end" } as ProviderEvent;
        })(),
    });
    const task = await createTask(first.call, {});
    await first.call("POST", `/api/tasks/${task.id}/run`);
    const [open] = await waitFor(async () => {
      const runs = await runsOf(first.call, task.id);
      return runs[0]?.status === "running" ? runs : null;
    });
    current = null;
    const second = await setup({ clock: "2026-11-25T12:05:00Z", database });
    const [run] = await runsOf(second.call, task.id);
    expect(run?.status).toBe("stopped");
    expect(run?.errorCode).toBe("interrupted");
    const conversationId = z.string().parse(open?.conversationId);
    first.engine.services.runner.stop(conversationId);
    await waitFor(async () => !first.engine.services.runner.isRunning(conversationId));
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

  it("keeps the person's time zone", async () => {
    const { call } = await setup();
    expect((await call("PUT", "/api/tasks/time-zone", { timeZone: "Mars/Olympus" })).status).toBe(400);
    await call("PUT", "/api/tasks/time-zone", { timeZone: "Europe/Lisbon" });
    expect(await (await call("GET", "/api/tasks/time-zone")).json()).toEqual({
      timeZone: "Europe/Lisbon",
      locale: "en",
    });
    await call("PUT", "/api/tasks/time-zone", { timeZone: "Europe/Lisbon", locale: "pt-BR" });
    expect(await (await call("GET", "/api/tasks/time-zone")).json()).toEqual({
      timeZone: "Europe/Lisbon",
      locale: "pt-BR",
    });
  });
});

const ApprovalList = z.object({
  approvals: z.array(
    z.object({
      id: z.string(),
      conversationId: z.string(),
      message: z.object({ key: z.string(), params: z.record(z.string(), z.unknown()) }).nullish(),
      detail: z.string(),
    }),
  ),
});

function scheduleFromChat(toolInput: Record<string, unknown>) {
  return (input: ProviderRequest) =>
    (async function* () {
      if (input.pendingRounds.length === 0 && input.tools.some((tool) => tool.name === "schedule_task")) {
        yield {
          type: "tool_call",
          call: { id: "call_task", name: "schedule_task", input: toolInput },
        } as ProviderEvent;
        yield { type: "stop", reason: "tool_calls" } as ProviderEvent;
        return;
      }
      yield { type: "text", text: "Done." } as ProviderEvent;
      yield { type: "stop", reason: "end" } as ProviderEvent;
    })();
}

async function startChat(call: Setup["call"], text: string) {
  const created = (await (await call("POST", "/api/conversations", { model })).json()) as {
    conversation: { id: string };
  };
  const sent = await call("POST", `/api/conversations/${created.conversation.id}/messages`, { text, model });
  expect(sent.status).toBeLessThan(300);
  return created.conversation.id;
}

async function settled(call: Setup["call"], conversationId: string) {
  await waitFor(async () => {
    const body = (await (await call("GET", `/api/conversations/${conversationId}`)).json()) as {
      running: boolean;
      conversation: { title: string };
    };
    return !body.running && body.conversation.title !== "";
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
}

async function pendingApproval(call: Setup["call"]) {
  return waitFor(async () => ApprovalList.parse(await (await call("GET", "/api/approvals")).json()).approvals[0]);
}

async function listTasks(call: Setup["call"]) {
  return z.object({ tasks: z.array(Task) }).parse(await (await call("GET", "/api/tasks")).json()).tasks;
}

describe("task tool", () => {
  const weeklyDigest = {
    title: "Monday sales digest",
    prompt: "Summarize last week's Northwind sales by region",
    schedule: { kind: "weekly", days: [1], time: "09:00" },
  };

  it("schedules from the conversation only after the person approves the card", async () => {
    const { call, systems } = await setup({ clock: "2026-11-25T12:00:00Z", reply: scheduleFromChat(weeklyDigest) });
    await call("PUT", "/api/tasks/time-zone", { timeZone: "America/Sao_Paulo", locale: "en" });
    const conversationId = await startChat(call, "Every Monday at 9, summarize last week's sales");
    const approval = await pendingApproval(call);
    expect(approval.conversationId).toBe(conversationId);
    expect(approval.message).toEqual({
      key: "tasks.approval.weekly",
      params: { title: "Monday sales digest", time: "09:00", days: "Monday" },
    });
    expect(approval.detail).toBe("Summarize last week's Northwind sales by region");
    expect(await listTasks(call)).toEqual([]);
    expect(systems[0]).toContain("time zone is America/Sao_Paulo");
    expect(systems[0]).toContain("(America/Sao_Paulo) it is now Wednesday, November 25 at 09:00");
    await call("POST", `/api/approvals/${approval.id}`, { decision: "allow_once" });
    const [task] = await waitFor(async () => {
      const tasks = await listTasks(call);
      return tasks.length > 0 ? tasks : null;
    });
    expect(task).toMatchObject({
      title: "Monday sales digest",
      timeZone: "America/Sao_Paulo",
      model,
      delivery: "new_conversation",
      nextRunAt: "2026-11-30T12:00:00.000Z",
    });
    await settled(call, conversationId);
  });

  it("creates nothing when the person denies the card", async () => {
    const { call } = await setup({ clock: "2026-11-25T12:00:00Z", reply: scheduleFromChat(weeklyDigest) });
    const conversationId = await startChat(call, "Every Monday at 9, summarize last week's sales");
    const approval = await pendingApproval(call);
    await call("POST", `/api/approvals/${approval.id}`, { decision: "deny" });
    await settled(call, conversationId);
    await waitFor(
      async () => ApprovalList.parse(await (await call("GET", "/api/approvals")).json()).approvals.length === 0,
    );
    expect(await listTasks(call)).toEqual([]);
  });

  it("names the weekdays in the person's language and can keep runs in this chat", async () => {
    const { call } = await setup({
      clock: "2026-11-25T12:00:00Z",
      reply: scheduleFromChat({
        ...weeklyDigest,
        schedule: { kind: "weekly", days: [4, 1], time: "08:30" },
        delivery: "this_conversation",
      }),
    });
    await call("PUT", "/api/tasks/time-zone", { timeZone: "America/Sao_Paulo", locale: "pt-BR" });
    const conversationId = await startChat(call, "Toda segunda e quinta às 8h30, resuma as vendas");
    const approval = await pendingApproval(call);
    expect(approval.message?.params.days).toBe("segunda-feira e quinta-feira");
    await call("POST", `/api/approvals/${approval.id}`, { decision: "allow_once" });
    const [task] = await waitFor(async () => {
      const tasks = await listTasks(call);
      return tasks.length > 0 ? tasks : null;
    });
    expect(task?.delivery).toBe("same_conversation");
    expect(task?.conversationId).toBe(conversationId);
    await settled(call, conversationId);
  });

  it("refuses a time that already passed before asking the person", async () => {
    const { call } = await setup({
      clock: "2026-11-25T12:00:00Z",
      reply: scheduleFromChat({ ...weeklyDigest, schedule: { kind: "once", date: "2026-11-20", time: "09:00" } }),
    });
    const conversationId = await startChat(call, "Last Friday at 9, remind me");
    const messages = await waitFor(async () => {
      const body = (await (await call("GET", `/api/conversations/${conversationId}`)).json()) as {
        messages: { status: string; parts: { type: string; status?: string }[] }[];
      };
      return body.messages[1]?.status === "done" ? body.messages : null;
    });
    expect(messages[1]?.parts.find((part) => part.type === "tool")?.status).toBe("error");
    expect(ApprovalList.parse(await (await call("GET", "/api/approvals")).json()).approvals).toEqual([]);
    await settled(call, conversationId);
  });

  it("is not offered to a scheduled run, so a run cannot schedule more tasks", async () => {
    const { engine, call, setClock, toolNames } = await setup({ clock: "2026-11-25T12:00:00Z" });
    await settled(call, await startChat(call, "Hello"));
    expect(toolNames[0]).toContain("schedule_task");
    const task = await createTask(call, { schedule: { kind: "daily", time: "09:00" } });
    setClock("2026-11-26T12:00:05Z");
    await engine.tasks.tick();
    await finishedRuns(call, task.id, 1);
    expect(toolNames[toolNames.length - 1]).not.toContain("schedule_task");
  });
});
