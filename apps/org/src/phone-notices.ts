import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { ComputerOwners, Sql } from "@polen/service";
import {
  MailLocale,
  type ComputerNoticeEvent,
  type ComputerNotification,
  type OrgAgentCall,
  type ServiceNotification,
} from "@polen/shared";
import { translate, type MessageKey } from "@polen/shared/i18n";
import { driveItemPath } from "./notifications.ts";

type Text = { title: MessageKey; body: MessageKey };
type CallBack = { about: string; path: string };
type Notice = { id: string; path: string; text: Text; emails: string[]; callBack?: CallBack };
type RingingCall = Extract<OrgAgentCall, { do: "ring" }>;

const RingAnswer = z.object({ ringing: z.array(z.string()) });

const RecipientRow = z.object({ email: z.string(), locale: MailLocale.nullable() });

const computerTexts: Record<ComputerNoticeEvent, Text> = {
  approval_waiting: { title: "push.approval.title", body: "phone.approval.body" },
  task_finished: { title: "push.task.done", body: "phone.taskDone.body" },
  task_failed: { title: "push.task.error", body: "phone.taskFailed.body" },
  agent_called: { title: "push.agent.called", body: "phone.agentCalled.body" },
};
const mentionText: Text = { title: "phone.mention.title", body: "phone.mention.body" };
const replyText: Text = { title: "phone.reply.title", body: "phone.reply.body" };

function ringIdOf({ computer, id }: Pick<OrgAgentCall, "computer" | "id">): string {
  return `agent_call:${computer}:${id}`;
}

function callBackOf({ about, callBack }: ComputerNotification): { callBack?: CallBack } {
  return about && callBack ? { callBack: { about, path: callBack } } : {};
}

export type PhoneNoticesOptions = {
  url: string;
  tokenFile: string;
  publicUrl: string;
  sql: Sql;
  owners: ComputerOwners;
  allowedDomains: readonly string[];
  defaultLocale: MailLocale;
  fetch?: typeof fetch;
  readToken?: () => Promise<string>;
  timeoutMs?: number;
  log?: (line: string) => void;
};

class NoticeRefused extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`the notice service answered ${status}`);
    this.status = status;
  }
}

export class PhoneNotices {
  private readonly options: PhoneNoticesOptions;
  private readonly fetchImpl: typeof fetch;
  private readonly readToken: () => Promise<string>;
  private readonly log: (line: string) => void;
  private readonly pending = new Set<Promise<void>>();

  constructor(options: PhoneNoticesOptions) {
    this.options = options;
    this.fetchImpl = options.fetch ?? fetch;
    this.readToken = options.readToken ?? (() => readFile(options.tokenFile, "utf8"));
    this.log = options.log ?? ((line) => process.stderr.write(`${line}\n`));
  }

  send(event: ServiceNotification): void {
    const sent = this.deliver(event)
      .catch(() => this.log("polen-org: a phone notice was not prepared"))
      .finally(() => this.pending.delete(sent));
    this.pending.add(sent);
  }

  async settled(): Promise<void> {
    await Promise.all([...this.pending]);
  }

  async ring({ computer, id, line, path, topic }: RingingCall): Promise<boolean> {
    const owner = await this.options.owners.ownerOf(computer);
    const [reached] = owner ? await this.byLocale([owner.email]) : [];
    if (!reached) return false;
    const [locale, [email]] = reached;
    const answer = await this.call("POST", "/v1/calls", {
      id: ringIdOf({ computer, id }),
      to: [
        {
          email,
          title: translate(locale, "phone.agentCall.title"),
          subtitle: topic,
          url: this.pageOf(path),
          line: { kind: "socket", ...line },
        },
      ],
    });
    return RingAnswer.parse(await answer.json()).ringing.length > 0;
  }

  async stopRinging(call: Pick<OrgAgentCall, "computer" | "id">): Promise<void> {
    await this.call("DELETE", `/v1/calls/${encodeURIComponent(ringIdOf(call))}`, { reason: "gone" });
  }

  private pageOf(path: string): string {
    return new URL(path, this.options.publicUrl).toString();
  }

  private async noticesOf(event: ServiceNotification): Promise<Notice[]> {
    switch (event.kind) {
      case "computer_notice": {
        const owner = await this.options.owners.ownerOf(event.computer);
        if (!owner) return [];
        const id = `${event.event}:${event.reference}`;
        return [
          { id, path: event.path, text: computerTexts[event.event], emails: [owner.email], ...callBackOf(event) },
        ];
      }
      case "drive_comment": {
        const actor = event.actor.email.toLowerCase();
        const told = (reason: "mention" | "reply") =>
          event.recipients.filter((entry) => entry.reason === reason).map((entry) => entry.email.toLowerCase());
        const mentioned = told("mention").filter((email) => email !== actor);
        const answered = told("reply").filter((email) => email !== actor && !mentioned.includes(email));
        const shared = { id: `drive_comment:${event.commentId}`, path: driveItemPath(event.item) };
        return [
          { ...shared, text: mentionText, emails: mentioned },
          { ...shared, text: replyText, emails: answered },
        ];
      }
      case "drive_mention": {
        const actor = event.actor.email.toLowerCase();
        return [
          {
            id: `drive_mention:${event.item.id}:${event.version}`,
            path: driveItemPath(event.item),
            text: mentionText,
            emails: event.recipients.map((email) => email.toLowerCase()).filter((email) => email !== actor),
          },
        ];
      }
      default:
        return [];
    }
  }

  private async byLocale(emails: readonly string[]): Promise<Map<MailLocale, string[]>> {
    const result = await this.options.sql.query(
      `SELECT lower(p.email) AS email, s.locale
       FROM org_people p LEFT JOIN org_notification_settings s ON s.person_id = p.id
       WHERE lower(p.email) = ANY($1) AND p.active
         AND NOT EXISTS (SELECT 1 FROM org_agents agent WHERE agent.id = p.id)`,
      [emails.map((email) => email.toLowerCase())],
    );
    const groups = new Map<MailLocale, string[]>();
    for (const raw of result.rows) {
      const { email, locale } = RecipientRow.parse(raw);
      if (!this.options.allowedDomains.includes(email.slice(email.lastIndexOf("@") + 1))) continue;
      const spoken = locale ?? this.options.defaultLocale;
      groups.set(spoken, [...new Set([...(groups.get(spoken) ?? []), email])]);
    }
    return groups;
  }

  private async deliver(event: ServiceNotification): Promise<void> {
    for (const notice of await this.noticesOf(event)) {
      if (notice.emails.length === 0) continue;
      const url = this.pageOf(notice.path);
      for (const [locale, to] of await this.byLocale(notice.emails)) {
        const title = translate(locale, notice.text.title);
        await this.post({
          id: notice.id,
          to,
          title,
          body: translate(locale, notice.text.body),
          url,
          ...(notice.callBack ? { private: this.privatePart(locale, title, notice.callBack) } : {}),
        });
      }
    }
  }

  private privatePart(locale: MailLocale, title: string, { about, path }: CallBack) {
    const label = translate(locale, "phone.agentCalled.callBack");
    return {
      title,
      body: about,
      actions: [{ id: "call", label, does: "open", icon: "call", url: this.pageOf(path) }],
    };
  }

  private async post(notice: { id: string; to: string[]; title: string; body: string; url: string }): Promise<void> {
    try {
      await this.call("POST", "/v1/notices", notice);
    } catch (error) {
      this.log(
        error instanceof NoticeRefused
          ? `polen-org: the notice service refused a phone notice (${error.status})`
          : "polen-org: the notice service did not take a phone notice",
      );
    }
  }

  private async call(method: "POST" | "DELETE", path: string, payload: unknown): Promise<Response> {
    const token = (await this.readToken()).trim();
    const response = await this.fetchImpl(`${this.options.url}${path}`, {
      method,
      body: JSON.stringify(payload),
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 5000),
    });
    if (!response.ok) throw new NoticeRefused(response.status);
    return response;
  }
}
