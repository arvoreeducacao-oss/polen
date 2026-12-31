import { and, asc, desc, eq, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import {
  Effort,
  TaskDelivery,
  TaskRunStatus,
  TaskRunTrigger,
  TaskSchedule,
  TaskOwner,
  TaskStatus,
  TaskTools,
  type CreateTaskBody,
  type ModelSelection,
  type Task,
  type TaskRun,
} from "@polen/shared";
import type { Database } from "../../db/client.ts";
import { newId } from "../../ids.ts";
import { tasksRuns, tasksTasks } from "./schema.ts";

type TaskRow = typeof tasksTasks.$inferSelect;
type RunRow = typeof tasksRuns.$inferSelect;

export type TaskPatch = Partial<{
  title: string;
  prompt: string;
  schedule: TaskSchedule;
  timeZone: string;
  model: ModelSelection | null;
  effort: Effort | null;
  projectId: string | null;
  tools: TaskTools;
  delivery: TaskDelivery;
  conversationId: string | null;
  status: TaskStatus;
  nextRunAt: string | null;
}>;

export type RunPatch = Partial<{
  conversationId: string | null;
  messageId: string | null;
  status: TaskRunStatus;
  finishedAt: string | null;
  errorCode: string | null;
  summary: string | null;
}>;

export type ScheduledConversation = { conversationId: string; taskId: string; taskTitle: string };

const openStatuses: TaskRunStatus[] = ["running", "waiting_approval"];

export class TaskStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async list(owner: TaskOwner = "person"): Promise<Task[]> {
    const rows = await this.db
      .select()
      .from(tasksTasks)
      .where(and(isNull(tasksTasks.deletedAt), eq(tasksTasks.owner, owner)))
      .orderBy(desc(tasksTasks.createdAt));
    const lastRuns = await this.lastRuns(rows.map((row) => row.id));
    return rows.flatMap((row) => toTask(row, lastRuns.get(row.id) ?? null) ?? []);
  }

  async get(id: string, owner: TaskOwner = "person"): Promise<Task | null> {
    const [row] = await this.db
      .select()
      .from(tasksTasks)
      .where(and(eq(tasksTasks.id, id), isNull(tasksTasks.deletedAt), eq(tasksTasks.owner, owner)));
    if (!row) return null;
    const lastRuns = await this.lastRuns([row.id]);
    return toTask(row, lastRuns.get(row.id) ?? null);
  }

  async create(
    body: CreateTaskBody,
    extra: { nextRunAt: string | null; now: string; owner?: TaskOwner },
  ): Promise<Task> {
    const id = newId("task");
    await this.db.insert(tasksTasks).values({
      id,
      title: body.title,
      prompt: body.prompt,
      scheduleJson: JSON.stringify(body.schedule),
      timeZone: body.timeZone,
      modelConnectionId: body.model?.connectionId ?? null,
      modelId: body.model?.modelId ?? null,
      effort: body.effort,
      projectId: body.projectId,
      toolsJson: JSON.stringify(body.tools),
      delivery: body.delivery,
      conversationId: body.conversationId,
      status: extra.nextRunAt ? "active" : "finished",
      owner: extra.owner ?? "person",
      nextRunAt: extra.nextRunAt,
      createdAt: extra.now,
      updatedAt: extra.now,
      deletedAt: null,
    });
    const created = await this.get(id, extra.owner ?? "person");
    if (!created) throw new Error("task_missing");
    return created;
  }

  async update(id: string, patch: TaskPatch, now: string): Promise<void> {
    await this.db
      .update(tasksTasks)
      .set({
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.prompt !== undefined ? { prompt: patch.prompt } : {}),
        ...(patch.schedule !== undefined ? { scheduleJson: JSON.stringify(patch.schedule) } : {}),
        ...(patch.timeZone !== undefined ? { timeZone: patch.timeZone } : {}),
        ...(patch.model !== undefined
          ? { modelConnectionId: patch.model?.connectionId ?? null, modelId: patch.model?.modelId ?? null }
          : {}),
        ...(patch.effort !== undefined ? { effort: patch.effort } : {}),
        ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
        ...(patch.tools !== undefined ? { toolsJson: JSON.stringify(patch.tools) } : {}),
        ...(patch.delivery !== undefined ? { delivery: patch.delivery } : {}),
        ...(patch.conversationId !== undefined ? { conversationId: patch.conversationId } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.nextRunAt !== undefined ? { nextRunAt: patch.nextRunAt } : {}),
        updatedAt: now,
      })
      .where(eq(tasksTasks.id, id));
  }

  async remove(id: string, now: string): Promise<void> {
    await this.db
      .update(tasksTasks)
      .set({ deletedAt: now, nextRunAt: null, updatedAt: now })
      .where(eq(tasksTasks.id, id));
  }

  async due(now: string): Promise<Task[]> {
    const rows = await this.db
      .select()
      .from(tasksTasks)
      .where(
        and(
          isNull(tasksTasks.deletedAt),
          eq(tasksTasks.status, "active"),
          isNotNull(tasksTasks.nextRunAt),
          lte(tasksTasks.nextRunAt, now),
        ),
      )
      .orderBy(asc(tasksTasks.nextRunAt));
    return rows.flatMap((row) => toTask(row, null) ?? []);
  }

  async earliestNextRun(): Promise<string | null> {
    const [row] = await this.db
      .select({ nextRunAt: tasksTasks.nextRunAt })
      .from(tasksTasks)
      .where(and(isNull(tasksTasks.deletedAt), eq(tasksTasks.status, "active"), isNotNull(tasksTasks.nextRunAt)))
      .orderBy(asc(tasksTasks.nextRunAt))
      .limit(1);
    return row?.nextRunAt ?? null;
  }

  async insertRun(input: {
    taskId: string;
    conversationId: string | null;
    trigger: TaskRunTrigger;
    scheduledFor: string;
    startedAt: string;
    status: TaskRunStatus;
    errorCode?: string | null;
    finishedAt?: string | null;
  }): Promise<TaskRun> {
    const row: RunRow = {
      id: newId("run"),
      taskId: input.taskId,
      conversationId: input.conversationId,
      messageId: null,
      trigger: input.trigger,
      scheduledFor: input.scheduledFor,
      startedAt: input.startedAt,
      finishedAt: input.finishedAt ?? null,
      status: input.status,
      errorCode: input.errorCode ?? null,
      summary: null,
    };
    await this.db.insert(tasksRuns).values(row);
    return toRun(row);
  }

  async updateRun(id: string, patch: RunPatch): Promise<void> {
    await this.db.update(tasksRuns).set(patch).where(eq(tasksRuns.id, id));
  }

  async getRun(id: string): Promise<TaskRun | null> {
    const [row] = await this.db.select().from(tasksRuns).where(eq(tasksRuns.id, id));
    return row ? toRun(row) : null;
  }

  async runs(taskId: string, limit: number): Promise<TaskRun[]> {
    const rows = await this.db
      .select()
      .from(tasksRuns)
      .where(eq(tasksRuns.taskId, taskId))
      .orderBy(desc(tasksRuns.startedAt))
      .limit(limit);
    return rows.map(toRun);
  }

  async interruptLeftovers(now: string): Promise<void> {
    await this.db
      .update(tasksRuns)
      .set({ status: "stopped", errorCode: "interrupted", finishedAt: now })
      .where(inArray(tasksRuns.status, openStatuses));
  }

  async scheduledConversations(limit: number): Promise<ScheduledConversation[]> {
    const rows = await this.db
      .select({ conversationId: tasksRuns.conversationId, taskId: tasksRuns.taskId, taskTitle: tasksTasks.title })
      .from(tasksRuns)
      .innerJoin(tasksTasks, eq(tasksTasks.id, tasksRuns.taskId))
      .where(and(isNotNull(tasksRuns.conversationId), eq(tasksTasks.owner, "person")))
      .orderBy(desc(tasksRuns.startedAt))
      .limit(limit);
    const seen = new Set<string>();
    const result: ScheduledConversation[] = [];
    for (const row of rows) {
      if (!row.conversationId || seen.has(row.conversationId)) continue;
      seen.add(row.conversationId);
      result.push({ conversationId: row.conversationId, taskId: row.taskId, taskTitle: row.taskTitle });
    }
    return result;
  }

  private async lastRuns(taskIds: string[]): Promise<Map<string, TaskRun>> {
    const result = new Map<string, TaskRun>();
    if (taskIds.length === 0) return result;
    const rows = await this.db
      .select()
      .from(tasksRuns)
      .where(inArray(tasksRuns.taskId, taskIds))
      .orderBy(desc(tasksRuns.startedAt));
    for (const row of rows) if (!result.has(row.taskId)) result.set(row.taskId, toRun(row));
    return result;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function toTask(row: TaskRow, lastRun: TaskRun | null): Task | null {
  const schedule = TaskSchedule.safeParse(parseJson(row.scheduleJson));
  if (!schedule.success) return null;
  const tools = TaskTools.safeParse(parseJson(row.toolsJson));
  const effort = Effort.safeParse(row.effort);
  const delivery = TaskDelivery.safeParse(row.delivery);
  const status = TaskStatus.safeParse(row.status);
  const owner = TaskOwner.safeParse(row.owner);
  return {
    id: row.id,
    title: row.title,
    prompt: row.prompt,
    schedule: schedule.data,
    timeZone: row.timeZone,
    model: row.modelConnectionId && row.modelId ? { connectionId: row.modelConnectionId, modelId: row.modelId } : null,
    effort: effort.success ? effort.data : null,
    projectId: row.projectId,
    tools: tools.success ? tools.data : { webSearch: false, research: false },
    delivery: delivery.success ? delivery.data : "new_conversation",
    conversationId: row.conversationId,
    status: status.success ? status.data : "paused",
    owner: owner.success ? owner.data : "person",
    nextRunAt: row.nextRunAt,
    lastRun,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toRun(row: RunRow): TaskRun {
  const status = TaskRunStatus.safeParse(row.status);
  const trigger = TaskRunTrigger.safeParse(row.trigger);
  return {
    id: row.id,
    taskId: row.taskId,
    conversationId: row.conversationId,
    trigger: trigger.success ? trigger.data : "schedule",
    scheduledFor: row.scheduledFor,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    status: status.success ? status.data : "error",
    errorCode: row.errorCode,
    summary: row.summary,
  };
}
