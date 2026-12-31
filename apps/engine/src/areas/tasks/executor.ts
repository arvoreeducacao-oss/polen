import {
  autoSelection,
  type Approval,
  type Conversation,
  type StreamEvent,
  type Task,
  type TaskNotificationKind,
  type TaskRun,
  type TaskRunStatus,
  type TaskRunTrigger,
} from "@polen/shared";
import type { ApprovalService } from "../../approvals/service.ts";
import { ChatError, type ChatService } from "../../chat/chat-service.ts";
import type { ChatRepository } from "../../chat/repository.ts";
import type { StreamHub } from "../../chat/stream-hub.ts";
import type { TaskNotifier } from "./notifier.ts";
import type { TaskStore } from "./store.ts";

type Finished = { status: "done" | "error" | "stopped"; errorCode: string | null };

export type RunStartListener = (task: Task, conversationId: string) => Promise<void>;

type ActiveRun = {
  runId: string;
  task: Task;
  conversationId: string;
  assistantIds: string[];
  finished: Map<string, Finished>;
  pendingApprovals: Set<string>;
  unsubscribe: () => void;
  settled: boolean;
};

const summaryLength = 280;

export class TaskExecutor {
  private readonly store: TaskStore;
  private readonly chat: ChatService;
  private readonly repository: ChatRepository;
  private readonly hub: StreamHub;
  private readonly notifier: TaskNotifier;
  private readonly now: () => number;
  private readonly active = new Map<string, ActiveRun>();
  private readonly startListeners: RunStartListener[] = [];
  private readonly stopListening: () => void;

  constructor(options: {
    store: TaskStore;
    chat: ChatService;
    repository: ChatRepository;
    hub: StreamHub;
    approvals: ApprovalService;
    notifier: TaskNotifier;
    now: () => number;
  }) {
    this.store = options.store;
    this.chat = options.chat;
    this.repository = options.repository;
    this.hub = options.hub;
    this.notifier = options.notifier;
    this.now = options.now;
    this.stopListening = options.approvals.onChange((approval) => void this.onApproval(approval));
  }

  onRunStart(listener: RunStartListener): void {
    this.startListeners.push(listener);
  }

  isRunning(taskId: string): boolean {
    for (const run of this.active.values()) if (run.task.id === taskId) return true;
    return false;
  }

  hasActiveRuns(): boolean {
    return this.active.size > 0;
  }

  runningIn(conversationId: string): Task | null {
    for (const run of this.active.values()) if (run.conversationId === conversationId) return run.task;
    return null;
  }

  close(): void {
    this.stopListening();
    for (const run of this.active.values()) run.unsubscribe();
    this.active.clear();
  }

  async start(task: Task, trigger: TaskRunTrigger, scheduledFor: string): Promise<TaskRun> {
    const startedAt = this.isoNow();
    if (this.isRunning(task.id)) {
      return this.store.insertRun({
        taskId: task.id,
        conversationId: null,
        trigger,
        scheduledFor,
        startedAt,
        status: "skipped",
        errorCode: "still_running",
        finishedAt: startedAt,
      });
    }
    const conversation = await this.conversationFor(task);
    const run = await this.store.insertRun({
      taskId: task.id,
      conversationId: conversation.id,
      trigger,
      scheduledFor,
      startedAt,
      status: "running",
    });
    for (const listener of this.startListeners) await listener(task, conversation.id).catch(() => undefined);
    const active: ActiveRun = {
      runId: run.id,
      task,
      conversationId: conversation.id,
      assistantIds: [],
      finished: new Map(),
      pendingApprovals: new Set(),
      unsubscribe: () => undefined,
      settled: false,
    };
    active.unsubscribe = this.hub.subscribe(conversation.id, (event) => void this.onStream(active, event));
    this.active.set(run.id, active);
    try {
      const { assistants } = await this.chat.send(conversation.id, {
        text: task.prompt,
        attachmentIds: [],
        model: task.model ?? { ...autoSelection },
        effort: task.effort ?? undefined,
        tools: task.tools,
      });
      if (assistants.length > 0) active.assistantIds = assistants.map((assistant) => assistant.id);
      await this.store.updateRun(run.id, { messageId: active.assistantIds[0] ?? null });
      await this.settleIfFinished(active);
    } catch (error) {
      const code = error instanceof ChatError ? error.code : "unknown";
      await this.finish(active, code === "busy" ? "skipped" : "error", code);
    }
    return (await this.store.getRun(run.id)) ?? run;
  }

  private async conversationFor(task: Task): Promise<Conversation> {
    if (task.delivery === "same_conversation" && task.conversationId) {
      const existing = await this.repository.getConversation(task.conversationId);
      if (existing) return existing;
    }
    const created = await this.repository.createConversation({
      kind: "chat",
      projectId: task.projectId,
      model: task.model,
      effort: task.effort,
    });
    await this.repository.updateConversation(created.id, { title: task.title });
    if (task.delivery === "same_conversation")
      await this.store.update(task.id, { conversationId: created.id }, this.isoNow());
    return { ...created, title: task.title };
  }

  private async onStream(active: ActiveRun, event: StreamEvent): Promise<void> {
    if (event.type === "message") {
      const { id, role, status } = event.message;
      if (active.assistantIds.length > 0 || role !== "assistant" || status !== "streaming") return;
      active.assistantIds = [id];
      await this.store.updateRun(active.runId, { messageId: id });
      return;
    }
    if (event.type !== "done") return;
    active.finished.set(event.messageId, { status: event.status, errorCode: event.errorCode });
    await this.settleIfFinished(active);
  }

  private async settleIfFinished(active: ActiveRun): Promise<void> {
    if (active.settled || active.assistantIds.length === 0) return;
    const results = active.assistantIds.map((id) => active.finished.get(id));
    if (results.some((result) => !result)) return;
    const first = results[0];
    if (!first) return;
    await this.finish(active, first.status, first.errorCode);
  }

  private async onApproval(approval: Approval): Promise<void> {
    const active = [...this.active.values()].find((run) => run.conversationId === approval.conversationId);
    if (!active || active.settled) return;
    if (approval.status === "pending") {
      active.pendingApprovals.add(approval.id);
      await this.store.updateRun(active.runId, { status: "waiting_approval" });
      this.notify(active, "task_run_needs_approval", "waiting_approval", approval.id);
      return;
    }
    active.pendingApprovals.delete(approval.id);
    if (active.pendingApprovals.size === 0 && !active.settled)
      await this.store.updateRun(active.runId, { status: "running" });
  }

  private async finish(active: ActiveRun, status: TaskRunStatus, errorCode: string | null): Promise<void> {
    if (active.settled) return;
    active.settled = true;
    active.unsubscribe();
    this.active.delete(active.runId);
    const summary = active.assistantIds[0] ? await this.summaryOf(active.assistantIds[0]) : null;
    await this.store.updateRun(active.runId, { status, errorCode, finishedAt: this.isoNow(), summary });
    if (status !== "skipped") this.notify(active, "task_run_finished", status, null);
  }

  private async summaryOf(messageId: string): Promise<string | null> {
    const message = await this.repository.getMessage(messageId);
    if (!message) return null;
    const text = message.parts
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join(" ")
      .replace(/[#*_`>]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) return null;
    return text.length > summaryLength ? `${text.slice(0, summaryLength - 1).trimEnd()}…` : text;
  }

  private notify(
    active: ActiveRun,
    kind: TaskNotificationKind,
    status: TaskRunStatus,
    approvalId: string | null,
  ): void {
    if (active.task.owner === "agent" && kind === "task_run_finished") return;
    this.notifier.emit({
      kind,
      taskId: active.task.id,
      taskTitle: active.task.title,
      runId: active.runId,
      conversationId: active.conversationId,
      status,
      approvalId,
      path: `/c/${active.conversationId}`,
      at: this.isoNow(),
    });
  }

  private isoNow(): string {
    return new Date(this.now()).toISOString();
  }
}
