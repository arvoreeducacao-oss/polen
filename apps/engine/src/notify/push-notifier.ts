import {
  agentVoiceLink,
  approvalPath,
  desktopRequestsPath,
  type AgentPushEvent,
  type Approval,
  type RelayedApproval,
  type TaskNotification,
} from "@polen/shared";
import { isMessageKey, translate, type Locale } from "@polen/shared/i18n";
import type { ApprovalService } from "../approvals/service.ts";
import { postToGateway, type GatewayPostOptions } from "./gateway-post.ts";

export function approvalNotification(approval: Approval, locale: Locale, path = approvalPath(approval.conversationId)) {
  const message = approval.message;
  const question = approval.kind === "question";
  const what =
    question && approval.title
      ? approval.title
      : message && isMessageKey(message.key)
        ? translate(locale, message.key, message.params)
        : translate(locale, `approval.${approval.kind}`);
  const where = approval.source ? ` ${translate(locale, "approval.in", { where: approval.source })}` : "";
  return {
    type: "approval" as const,
    tag: approval.id,
    title: translate(locale, question ? "question.notice_one" : "push.approval.title"),
    body: `${what}${where}`.slice(0, 300),
    url: path,
  };
}

const finishedStatuses = new Set(["done", "error", "stopped"] as const);
type FinishedStatus = "done" | "error" | "stopped";

function isFinished(status: TaskNotification["status"]): status is FinishedStatus {
  return finishedStatuses.has(status as FinishedStatus);
}

export function taskNotification(notification: TaskNotification, locale: Locale) {
  if (notification.kind !== "task_run_finished" || !isFinished(notification.status)) return null;
  return {
    type: "task" as const,
    tag: notification.runId,
    title: translate(locale, `push.task.${notification.status}`),
    body: notification.taskTitle.slice(0, 300),
    url: notification.path,
    outcome: notification.status,
  };
}

function pushTag(prefix: string, id: string): string {
  return `${prefix}_${id.toLowerCase().replace(/[^a-z0-9_]/g, "_")}`.slice(0, 80);
}

export function agentNotification(event: AgentPushEvent, locale: Locale) {
  const titles = event.titles.filter(Boolean).join(", ");
  const body = titles || translate(locale, event.kind === "brief" ? "push.agent.briefEmpty" : "push.agent.open");
  return {
    type: "agent" as const,
    tag: pushTag("agent", event.messageId),
    title: translate(locale, `push.agent.${event.kind}`),
    body: body.slice(0, 300),
    url: event.path,
    ...(event.kind === "called" ? { callBack: agentVoiceLink(event.messageId) } : {}),
  };
}

export class PushNotifier {
  private readonly gateway: GatewayPostOptions;
  private readonly locale: () => Promise<Locale>;
  private readonly incognito: (conversationId: string) => Promise<boolean>;

  constructor(
    options: GatewayPostOptions & {
      locale: () => Promise<Locale>;
      incognito?: (conversationId: string) => Promise<boolean>;
    },
  ) {
    this.gateway = options;
    this.locale = options.locale;
    this.incognito = options.incognito ?? (async () => false);
  }

  attach(approvals: ApprovalService): () => void {
    return approvals.onChange((approval) => {
      if (approval.status === "pending") void this.notify(approval).catch(() => undefined);
    });
  }

  attachTasks(onNotification: (listener: (notification: TaskNotification) => void) => () => void): () => void {
    return onNotification((notification) => void this.notifyTask(notification).catch(() => undefined));
  }

  async notify(approval: Approval): Promise<void> {
    if (await this.incognito(approval.conversationId).catch(() => true)) return;
    await this.post(approvalNotification(approval, await this.locale()));
  }

  async notifyRelayed(approval: RelayedApproval, desktopName: string): Promise<void> {
    if (approval.incognito) return;
    const named = { ...approval, source: `${desktopName} · ${approval.source}` };
    await this.post(approvalNotification(named, await this.locale(), desktopRequestsPath));
  }

  async notifyAgent(event: AgentPushEvent): Promise<void> {
    await this.post(agentNotification(event, await this.locale()));
  }

  async notifyTask(notification: TaskNotification): Promise<void> {
    const message = taskNotification(notification, await this.locale());
    if (message) await this.post(message);
  }

  private async post(
    message:
      | ReturnType<typeof approvalNotification>
      | NonNullable<ReturnType<typeof taskNotification>>
      | ReturnType<typeof agentNotification>,
  ) {
    await postToGateway(this.gateway, "/gateway/internal/notify", message);
  }
}
