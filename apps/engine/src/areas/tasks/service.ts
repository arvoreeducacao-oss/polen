import { z } from "zod";
import {
  TaskLocale,
  TimeZone,
  isAuto,
  isTimeZone,
  nextRunAfter,
  type CreateTaskBody,
  type Task,
  type TaskRun,
  type TaskStatus,
  type TaskTimeZoneBody,
  type UpdateTaskBody,
} from "@polen/shared";
import type { ChatRepository } from "../../chat/repository.ts";
import type { ConnectionService } from "../../connections/service.ts";
import { Preferences, type SettingsService } from "../../settings/service.ts";
import type { TaskExecutor } from "./executor.ts";
import type { TaskScheduler } from "./scheduler.ts";
import type { ScheduledConversation, TaskPatch, TaskStore } from "./store.ts";

export const timeZoneKey = "tasks_time_zone";

const StoredPerson = z.object({ timeZone: TimeZone.optional(), locale: TaskLocale.optional() });

export type TaskPerson = { timeZone: string; locale: TaskLocale };

export class TaskError extends Error {
  readonly code: string;
  readonly status: 400 | 404 | 409;
  constructor(code: string, status: 400 | 404 | 409) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export class TaskService {
  private readonly store: TaskStore;
  private readonly executor: TaskExecutor;
  private readonly scheduler: TaskScheduler;
  private readonly repository: ChatRepository;
  private readonly connections: ConnectionService;
  private readonly settings: SettingsService;
  private readonly now: () => number;

  constructor(options: {
    store: TaskStore;
    executor: TaskExecutor;
    scheduler: TaskScheduler;
    repository: ChatRepository;
    connections: ConnectionService;
    settings: SettingsService;
    now: () => number;
  }) {
    this.store = options.store;
    this.executor = options.executor;
    this.scheduler = options.scheduler;
    this.repository = options.repository;
    this.connections = options.connections;
    this.settings = options.settings;
    this.now = options.now;
  }

  list(): Promise<Task[]> {
    return this.store.list();
  }

  async get(id: string): Promise<Task> {
    const task = await this.store.get(id);
    if (!task) throw new TaskError("not_found", 404);
    return task;
  }

  async runs(id: string, limit: number): Promise<TaskRun[]> {
    await this.get(id);
    return this.store.runs(id, limit);
  }

  scheduledConversations(limit: number): Promise<ScheduledConversation[]> {
    return this.store.scheduledConversations(limit);
  }

  async create(body: CreateTaskBody): Promise<Task> {
    await this.checkModel(body.model);
    if (body.conversationId && !(await this.repository.getConversation(body.conversationId)))
      throw new TaskError("conversation_not_found", 400);
    const next = nextRunAfter(body.schedule, body.timeZone, this.now());
    if (next === null) throw new TaskError("in_the_past", 400);
    const task = await this.store.create(
      { ...body, conversationId: body.delivery === "same_conversation" ? body.conversationId : null },
      { nextRunAt: new Date(next).toISOString(), now: this.isoNow() },
    );
    this.scheduler.wake();
    return task;
  }

  async update(id: string, body: UpdateTaskBody): Promise<Task> {
    const task = await this.get(id);
    if (body.model !== undefined) await this.checkModel(body.model);
    const schedule = body.schedule ?? task.schedule;
    const timeZone = body.timeZone ?? task.timeZone;
    const timingChanged = body.schedule !== undefined || body.timeZone !== undefined;
    const status: TaskStatus = body.status ?? (task.status === "finished" && timingChanged ? "active" : task.status);
    const { status: _status, ...fields } = body;
    const patch: TaskPatch = { ...fields, status };
    if (status === "paused") patch.nextRunAt = null;
    if (status === "active" && (timingChanged || task.status !== "active" || !task.nextRunAt)) {
      const next = nextRunAfter(schedule, timeZone, this.now());
      if (next === null) throw new TaskError("in_the_past", 400);
      patch.nextRunAt = new Date(next).toISOString();
    }
    if (body.delivery === "new_conversation") patch.conversationId = null;
    await this.store.update(id, patch, this.isoNow());
    this.scheduler.wake();
    return this.get(id);
  }

  async remove(id: string): Promise<void> {
    await this.get(id);
    await this.store.remove(id, this.isoNow());
  }

  async runNow(id: string): Promise<TaskRun> {
    const task = await this.get(id);
    if (this.executor.isRunning(id)) throw new TaskError("busy", 409);
    return this.executor.start(task, "manual", this.isoNow());
  }

  async person(): Promise<TaskPerson> {
    const stored = await this.settings.read(timeZoneKey, StoredPerson);
    const preferences = await this.settings.read("preferences", Preferences);
    const locale = preferences.locale === "auto" ? (stored.locale ?? "en") : preferences.locale;
    if (stored.timeZone) return { timeZone: stored.timeZone, locale };
    const system = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return { timeZone: system && isTimeZone(system) ? system : "UTC", locale };
  }

  async setPerson(body: TaskTimeZoneBody): Promise<TaskPerson> {
    const stored = await this.settings.read(timeZoneKey, StoredPerson);
    await this.settings.write(timeZoneKey, { timeZone: body.timeZone, locale: body.locale ?? stored.locale });
    return this.person();
  }

  private async checkModel(model: CreateTaskBody["model"]): Promise<void> {
    if (!model || isAuto(model)) return;
    if (!(await this.connections.findModel(model.connectionId, model.modelId)))
      throw new TaskError("no_connection", 400);
  }

  private isoNow(): string {
    return new Date(this.now()).toISOString();
  }
}
