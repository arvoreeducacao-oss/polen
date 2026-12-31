import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  MailLocale,
  defaultEmailNotificationChoices,
  notificationTopicOf,
  type CompanyInfo,
  type EmailNotificationChoices,
  type EmailNotificationTopic,
  type EmailNotificationsUpdate,
  type MailedNotification,
  type MyEmailNotifications,
  type NotifiedDriveItem,
} from "@polen/shared";
import { translate } from "@polen/shared/i18n";
import { readCompany, type CompanyDefaults } from "./company.ts";
import { enqueueMail } from "./mail/outbox.ts";
import {
  accessRequestView,
  commentView,
  documentMentionView,
  deviceView,
  renderMail,
  sharedView,
  spendView,
  type MailFrame,
  type MailView,
} from "./mail/templates.ts";
import { monthStartAfter } from "./month.ts";

const SettingsRow = z.object({
  shared: z.boolean(),
  comments: z.boolean(),
  spend: z.boolean(),
  devices: z.boolean(),
  locale: MailLocale.nullable(),
});

const RecipientRow = z.object({
  id: z.string(),
  email: z.string(),
  active: z.boolean(),
  shared: z.boolean().nullable(),
  comments: z.boolean().nullable(),
  spend: z.boolean().nullable(),
  devices: z.boolean().nullable(),
  locale: MailLocale.nullable(),
});
type RecipientRow = z.infer<typeof RecipientRow>;

export async function readEmailChoices(
  sql: Sql,
  personId: string,
): Promise<{ choices: EmailNotificationChoices; locale: MailLocale | null }> {
  const result = await sql.query(
    "SELECT shared, comments, spend, devices, locale FROM org_notification_settings WHERE person_id = $1",
    [personId],
  );
  const row = result.rows[0] ? SettingsRow.parse(result.rows[0]) : null;
  if (!row) return { choices: { ...defaultEmailNotificationChoices }, locale: null };
  const { locale, ...choices } = row;
  return { choices, locale };
}

export async function myEmailNotifications(
  sql: Sql,
  caller: { personId: string; email: string },
  available: boolean,
): Promise<MyEmailNotifications> {
  const { choices, locale } = await readEmailChoices(sql, caller.personId);
  return { email: caller.email, available, choices, locale };
}

export async function updateEmailChoices(sql: Sql, personId: string, change: EmailNotificationsUpdate): Promise<void> {
  const current = await readEmailChoices(sql, personId);
  const next = {
    shared: change.shared ?? current.choices.shared,
    comments: change.comments ?? current.choices.comments,
    spend: change.spend ?? current.choices.spend,
    devices: change.devices ?? current.choices.devices,
    locale: change.locale ?? current.locale,
  };
  await sql.query(
    `INSERT INTO org_notification_settings (person_id, shared, comments, spend, devices, locale, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (person_id) DO UPDATE SET shared = EXCLUDED.shared, comments = EXCLUDED.comments,
       spend = EXCLUDED.spend, devices = EXCLUDED.devices, locale = EXCLUDED.locale, updated_at = now()`,
    [personId, next.shared, next.comments, next.spend, next.devices, next.locale],
  );
}

export type NotifierOptions = {
  sql: Sql;
  company: CompanyDefaults;
  publicUrl: string;
  fromAddress: string;
  defaultLocale: MailLocale;
  onQueued?: () => void;
  now?: () => number;
};

export function driveItemPath(item: Pick<NotifiedDriveItem, "id" | "kind">): string {
  const id = encodeURIComponent(item.id);
  return item.kind === "folder" ? `/drive/f/${id}` : `/drive/i/${id}`;
}

export const shareDialogQuery = "share=requests";

export const settingsPaths = {
  notifications: "/settings/devices#email",
  usage: "/settings/ai",
  devices: "/settings/devices",
} as const;

type Delivery = { recipient: RecipientRow; dedupeKey: string; view: (locale: MailLocale) => MailView };

export class Notifier {
  private readonly options: NotifierOptions;
  private readonly now: () => number;

  constructor(options: NotifierOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
  }

  private link(path: string): string {
    return new URL(path, this.options.publicUrl).toString();
  }

  private allowed(email: string): boolean {
    return this.options.company.domains.includes(email.slice(email.lastIndexOf("@") + 1).toLowerCase());
  }

  private async recipients(where: { emails: readonly string[] } | { personId: string }): Promise<RecipientRow[]> {
    const filter = "emails" in where ? "lower(p.email) = ANY($1)" : "p.id = $1";
    const value = "emails" in where ? where.emails.map((email) => email.toLowerCase()) : where.personId;
    const result = await this.options.sql.query(
      `SELECT p.id, p.email, p.active, s.shared, s.comments, s.spend, s.devices, s.locale
       FROM org_people p LEFT JOIN org_notification_settings s ON s.person_id = p.id
       WHERE ${filter} AND NOT EXISTS (SELECT 1 FROM org_agents agent WHERE agent.id = p.id)`,
      [value],
    );
    return result.rows.map((raw) => RecipientRow.parse(raw));
  }

  private wants(recipient: RecipientRow, topic: EmailNotificationTopic): boolean {
    return recipient.active && this.allowed(recipient.email) && (recipient[topic] ?? true);
  }

  private async deliver(topic: EmailNotificationTopic, company: CompanyInfo, deliveries: Delivery[]): Promise<number> {
    let queued = 0;
    for (const delivery of deliveries) {
      if (!this.wants(delivery.recipient, topic)) continue;
      const locale = delivery.recipient.locale ?? this.options.defaultLocale;
      const frame: MailFrame = {
        locale,
        company: company.name,
        settingsUrl: this.link(settingsPaths.notifications),
      };
      const inserted = await enqueueMail(
        this.options.sql,
        {
          dedupeKey: delivery.dedupeKey,
          personId: delivery.recipient.id,
          topic,
          recipient: delivery.recipient.email.toLowerCase(),
          fromName: translate(locale, "mail.fromName", { company: company.name }),
          mail: renderMail(delivery.view(locale), frame),
        },
        this.options.fromAddress,
        new Date(this.now()),
      );
      if (inserted) queued += 1;
    }
    if (queued > 0) this.options.onQueued?.();
    return queued;
  }

  async fromService(event: MailedNotification): Promise<number> {
    const company = await readCompany(this.options.sql, this.options.company);
    const topic = notificationTopicOf[event.kind];
    switch (event.kind) {
      case "drive_shared": {
        const found = await this.recipients({ emails: event.recipients });
        const actor = event.actor.email.toLowerCase();
        return this.deliver(
          topic,
          company,
          found
            .filter((recipient) => recipient.email.toLowerCase() !== actor)
            .map((recipient) => ({
              recipient,
              dedupeKey: `drive_shared:${event.item.id}:${event.role}:${recipient.id}`,
              view: (locale) =>
                sharedView(locale, {
                  actor: event.actor,
                  item: event.item,
                  role: event.role,
                  company: company.name,
                  url: this.link(driveItemPath(event.item)),
                }),
            })),
        );
      }
      case "drive_comment": {
        const reasons = new Map(event.recipients.map((entry) => [entry.email.toLowerCase(), entry.reason]));
        const found = await this.recipients({ emails: [...reasons.keys()] });
        const actor = event.actor.email.toLowerCase();
        return this.deliver(
          topic,
          company,
          found
            .filter((recipient) => recipient.email.toLowerCase() !== actor)
            .map((recipient) => ({
              recipient,
              dedupeKey: `drive_comment:${event.commentId}:${recipient.id}`,
              view: (locale) =>
                commentView(locale, {
                  actor: event.actor,
                  item: event.item,
                  reason: reasons.get(recipient.email.toLowerCase()) ?? "mention",
                  at: new Date(this.now()),
                  timeZone: company.timeZone,
                  url: this.link(driveItemPath(event.item)),
                }),
            })),
        );
      }
      case "drive_mention": {
        const found = await this.recipients({ emails: event.recipients });
        const actor = event.actor.email.toLowerCase();
        return this.deliver(
          topic,
          company,
          found
            .filter((recipient) => recipient.email.toLowerCase() !== actor)
            .map((recipient) => ({
              recipient,
              dedupeKey: `drive_mention:${event.item.id}:${event.version}:${recipient.id}`,
              view: (locale) =>
                documentMentionView(locale, {
                  actor: event.actor,
                  item: event.item,
                  at: new Date(this.now()),
                  timeZone: company.timeZone,
                  url: this.link(driveItemPath(event.item)),
                }),
            })),
        );
      }
      case "drive_access_requested": {
        const found = await this.recipients({ emails: event.recipients });
        const actor = event.actor.email.toLowerCase();
        const day = new Date(this.now()).toISOString().slice(0, 10);
        return this.deliver(
          topic,
          company,
          found
            .filter((recipient) => recipient.email.toLowerCase() !== actor)
            .map((recipient) => ({
              recipient,
              dedupeKey: `drive_access_requested:${event.item.id}:${actor}:${day}:${recipient.id}`,
              view: (locale) =>
                accessRequestView(locale, {
                  actor: event.actor,
                  item: event.item,
                  role: event.role,
                  company: company.name,
                  url: this.link(`${driveItemPath(event.item)}?${shareDialogQuery}`),
                }),
            })),
        );
      }
      case "device_linked": {
        const found = await this.recipients({ emails: [event.email] });
        return this.deliver(
          topic,
          company,
          found.map((recipient) => ({
            recipient,
            dedupeKey: `device_linked:${event.device.id}:${recipient.id}`,
            view: (locale) =>
              deviceView(locale, {
                device: event.device,
                at: new Date(event.at),
                timeZone: company.timeZone,
                url: this.link(settingsPaths.devices),
              }),
          })),
        );
      }
    }
  }

  async spendCrossed(input: { personId: string; state: "warning" | "blocked"; month: string }): Promise<number> {
    const company = await readCompany(this.options.sql, this.options.company);
    const found = await this.recipients({ personId: input.personId });
    const resetsAt = monthStartAfter(this.now(), company.timeZone);
    return this.deliver(
      "spend",
      company,
      found.map((recipient) => ({
        recipient,
        dedupeKey: `spend_${input.state}:${input.month}:${recipient.id}`,
        view: (locale) =>
          spendView(locale, {
            state: input.state,
            resetsAt,
            timeZone: company.timeZone,
            url: this.link(settingsPaths.usage),
          }),
      })),
    );
  }
}
