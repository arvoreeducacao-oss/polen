import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Sql } from "@polen/service";
import type { EmailNotificationTopic } from "@polen/shared";
import { inlineImagesFor } from "./images.ts";
import { buildMessage, newMessageId } from "./message.ts";
import { SmtpError, type MailTransport } from "./smtp.ts";
import type { RenderedMail } from "./templates.ts";

export type QueuedMail = {
  dedupeKey: string;
  personId: string;
  topic: EmailNotificationTopic;
  recipient: string;
  fromName: string;
  mail: RenderedMail;
};

export type DeliveryReport = { sent: number; retried: number; failed: number };

export const maxMailAttempts = 10;
const claimMinutes = 5;
const firstRetrySeconds = 60;
const lastRetrySeconds = 60 * 60;

const ClaimedRow = z.object({
  id: z.string(),
  recipient: z.string(),
  from_name: z.string(),
  subject: z.string(),
  text_body: z.string(),
  html_body: z.string(),
  message_id: z.string(),
  attempts: z.coerce.number().int(),
});

export async function enqueueMail(sql: Sql, queued: QueuedMail, fromAddress: string, now: Date): Promise<boolean> {
  const inserted = await sql.query(
    `INSERT INTO org_mail_outbox (id, dedupe_key, person_id, topic, recipient, from_name, subject, text_body,
       html_body, message_id, next_attempt_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)
     ON CONFLICT (dedupe_key) DO NOTHING
     RETURNING id`,
    [
      randomBytes(12).toString("base64url"),
      queued.dedupeKey,
      queued.personId,
      queued.topic,
      queued.recipient,
      queued.fromName,
      queued.mail.subject,
      queued.mail.text,
      queued.mail.html,
      newMessageId(fromAddress),
      now.toISOString(),
    ],
  );
  return inserted.rows.length > 0;
}

export function retryDelaySeconds(attempts: number): number {
  return Math.min(firstRetrySeconds * 2 ** Math.max(attempts - 1, 0), lastRetrySeconds);
}

function inDomains(address: string, domains: readonly string[]): boolean {
  return domains.includes(address.slice(address.lastIndexOf("@") + 1).toLowerCase());
}

function failureCode(error: unknown): string {
  if (error instanceof SmtpError) return `${error.stage}${error.code === null ? "" : `_${error.code}`}`;
  return "unknown";
}

export class MailOutbox {
  private readonly sql: Sql;
  private readonly transport: MailTransport;
  private readonly fromAddress: string;
  private readonly allowedDomains: readonly string[];
  private readonly now: () => number;
  private readonly batchSize: number;
  private readonly log: (line: string) => void;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<DeliveryReport> | null = null;
  private again = false;

  constructor(options: {
    sql: Sql;
    transport: MailTransport;
    fromAddress: string;
    allowedDomains: readonly string[];
    now?: () => number;
    batchSize?: number;
    log?: (line: string) => void;
  }) {
    this.sql = options.sql;
    this.transport = options.transport;
    this.fromAddress = options.fromAddress;
    this.allowedDomains = options.allowedDomains;
    this.now = options.now ?? Date.now;
    this.batchSize = options.batchSize ?? 20;
    this.log = options.log ?? ((line) => process.stderr.write(`${line}\n`));
  }

  start(intervalMs = 15_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.kick(), intervalMs);
    this.timer.unref();
    this.kick();
  }

  kick(): void {
    if (this.running) {
      this.again = true;
      return;
    }
    void this.deliverDue()
      .catch(() => {
        this.log("polen-org: the mail outbox could not run");
        return { sent: 0, retried: 0, failed: 0 };
      })
      .finally(() => {
        if (!this.again) return;
        this.again = false;
        this.kick();
      });
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running?.catch(() => undefined);
  }

  deliverDue(): Promise<DeliveryReport> {
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(): Promise<DeliveryReport> {
    const report: DeliveryReport = { sent: 0, retried: 0, failed: 0 };
    const now = new Date(this.now());
    const claimed = await this.sql.query(
      `UPDATE org_mail_outbox SET locked_until = $2, attempts = attempts + 1
       WHERE id IN (
         SELECT id FROM org_mail_outbox
         WHERE status = 'pending' AND next_attempt_at <= $1 AND (locked_until IS NULL OR locked_until <= $1)
         ORDER BY next_attempt_at, id
         LIMIT $3
         FOR UPDATE SKIP LOCKED)
       RETURNING id, recipient, from_name, subject, text_body, html_body, message_id, attempts`,
      [now.toISOString(), new Date(now.getTime() + claimMinutes * 60_000).toISOString(), this.batchSize],
    );
    for (const raw of claimed.rows) {
      const row = ClaimedRow.parse(raw);
      await this.deliver(row, report);
    }
    return report;
  }

  private async deliver(row: z.infer<typeof ClaimedRow>, report: DeliveryReport): Promise<void> {
    if (!inDomains(row.recipient, this.allowedDomains)) {
      await this.finish(row.id, "failed", "not_allowed");
      report.failed += 1;
      return;
    }
    try {
      const message = buildMessage({
        from: { address: this.fromAddress, name: row.from_name },
        to: row.recipient,
        subject: row.subject,
        text: row.text_body,
        html: row.html_body,
        inline: inlineImagesFor(row.html_body),
        messageId: row.message_id,
        date: new Date(this.now()),
      });
      await this.transport.send({ from: this.fromAddress, to: row.recipient, message });
    } catch (error) {
      const code = failureCode(error);
      const permanent = error instanceof SmtpError && error.permanent;
      if (permanent || row.attempts >= maxMailAttempts) {
        await this.finish(row.id, "failed", code);
        report.failed += 1;
        this.log(`polen-org: an e-mail was dropped after ${row.attempts} attempts (${code})`);
        return;
      }
      const next = new Date(this.now() + retryDelaySeconds(row.attempts) * 1000);
      await this.sql.query(
        "UPDATE org_mail_outbox SET locked_until = NULL, next_attempt_at = $2, last_error = $3 WHERE id = $1",
        [row.id, next.toISOString(), code],
      );
      report.retried += 1;
      this.log(`polen-org: an e-mail will be retried (${code})`);
      return;
    }
    await this.finish(row.id, "sent", null);
    report.sent += 1;
  }

  private async finish(id: string, status: "sent" | "failed", code: string | null): Promise<void> {
    await this.sql.query(
      `UPDATE org_mail_outbox SET status = $2, last_error = $3, locked_until = NULL, finished_at = $4,
         text_body = '', html_body = ''
       WHERE id = $1`,
      [id, status, code, new Date(this.now()).toISOString()],
    );
  }
}

export const mailOutboxRetentionDays = 30;

export async function pruneMailOutbox(sql: Sql, now: Date): Promise<number> {
  const before = new Date(now.getTime() - mailOutboxRetentionDays * 86_400_000).toISOString();
  const removed = await sql.query(
    "DELETE FROM org_mail_outbox WHERE status <> 'pending' AND finished_at < $1 RETURNING id",
    [before],
  );
  return removed.rows.length;
}
