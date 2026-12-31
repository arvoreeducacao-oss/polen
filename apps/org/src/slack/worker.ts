import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  MailLocale,
  maxSlackRequestChars,
  maxSlackThreadMessageChars,
  maxSlackThreadMessages,
  type SlackPerson,
  type SlackThreadMessage,
  type SlackTurnStart,
  type SlackTurnStatus,
} from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { translate, type MessageKey } from "@polen/shared/i18n";
import type { GatewayTurnAnswer, SlackTurns } from "./gateway-turns.ts";
import { SlackApiError } from "./socket-mode.ts";
import { markdownToSlack, mentionedIds, readableSlackText, slackLink, slackPlain } from "./text.ts";
import { SlackRateLimited, SlackWebApi, type SlackUser } from "./web-api.ts";

export type SlackWorkerApp = { botToken: string; teamId: string; botUserId: string };

const claimSeconds = 300;
const staleQueuedMs = 10 * 60_000;
const startDeadlineMs = 5 * 60_000;
const answerDeadlineMs = 30 * 60_000;
const startingRetrySeconds = 10;
const busyRetrySeconds = 15;
const firstPollSeconds = 3;
const laterPollSeconds = 15;
const quickPollWindowMs = 2 * 60_000;
const maxFailures = 5;
const workingReaction = "eyes";
const maxNamesLooked = 10;
const titleChars = 80;

const EventRow = z.object({
  id: z.string(),
  team_id: z.string(),
  kind: z.enum(["mention", "direct"]),
  channel_id: z.string(),
  user_id: z.string(),
  user_team_id: z.string().nullable(),
  message_ts: z.string(),
  thread_ts: z.string().nullable(),
  text: z.string(),
  status: z.enum(["queued", "running", "done", "failed"]),
  person_id: z.string().nullable(),
  request_id: z.string().nullable(),
  started_at: z.coerce.date().nullable(),
  approval_noticed: z.boolean(),
  failures: z.coerce.number().int(),
  created_at: z.coerce.date(),
});
type EventRow = z.infer<typeof EventRow>;

const PersonRow = z.object({
  id: z.string(),
  email: z.string(),
  sub: z.string().nullable(),
  active: z.boolean(),
  locale: MailLocale.nullable(),
});

type Person = { id: string; email: string; sub: string; locale: MailLocale };

type Outcome =
  | { kind: "later"; seconds: number; failed?: boolean }
  | { kind: "started"; person: Person; requestId: string }
  | { kind: "polling"; seconds: number; approvalNoticed?: boolean }
  | { kind: "finished"; outcome: string; status: "done" | "failed" };

export class SlackWorker {
  private readonly sql: Sql;
  private readonly app: () => Promise<SlackWorkerApp | null>;
  private readonly turns: SlackTurns;
  private readonly allowedDomains: readonly string[];
  private readonly company: string;
  private readonly publicUrl: string | null;
  private readonly defaultLocale: MailLocale;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly batchSize: number;
  private readonly log: (line: string) => void;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<number> | null = null;
  private again = false;

  constructor(options: {
    sql: Sql;
    app: () => Promise<SlackWorkerApp | null>;
    turns: SlackTurns;
    allowedDomains: readonly string[];
    company: string;
    publicUrl: string | null;
    defaultLocale: MailLocale;
    fetch?: typeof fetch;
    now?: () => number;
    batchSize?: number;
    log?: (line: string) => void;
  }) {
    this.sql = options.sql;
    this.app = options.app;
    this.turns = options.turns;
    this.allowedDomains = options.allowedDomains.map((domain) => domain.toLowerCase());
    this.company = options.company;
    this.publicUrl = options.publicUrl;
    this.defaultLocale = options.defaultLocale;
    this.fetchFn = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.batchSize = options.batchSize ?? 5;
    this.log = options.log ?? ((line) => process.stderr.write(`${line}\n`));
  }

  start(intervalMs = 2_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.kick(), intervalMs);
    this.timer.unref();
    this.kick();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }

  kick(): void {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = this.runDue()
      .catch(() => {
        this.log("polen-org: the Slack worker could not run");
        return 0;
      })
      .finally(() => {
        this.running = null;
        if (this.again) {
          this.again = false;
          this.kick();
        }
      });
  }

  async runDue(): Promise<number> {
    const app = await this.app();
    if (!app) return 0;
    const rows = await this.claim();
    const api = new SlackWebApi(app.botToken, this.fetchFn);
    for (const row of rows) {
      let outcome: Outcome;
      try {
        outcome = row.status === "queued" ? await this.begin(row, app, api) : await this.follow(row, api);
      } catch (error) {
        outcome = this.failureOutcome(row, error);
        if (outcome.kind === "finished") await this.replyAfterFailure(row, api);
      }
      await this.save(row, outcome);
    }
    return rows.length;
  }

  private async claim(): Promise<EventRow[]> {
    const now = new Date(this.now());
    const result = await this.sql.query(
      `UPDATE org_slack_events SET next_attempt_at = $2
       WHERE id IN (
         SELECT id FROM org_slack_events
         WHERE status IN ('queued', 'running') AND next_attempt_at <= $1
         ORDER BY next_attempt_at LIMIT $3
         FOR UPDATE SKIP LOCKED)
       RETURNING id, team_id, kind, channel_id, user_id, user_team_id, message_ts, thread_ts, text, status, person_id,
         request_id, started_at, approval_noticed, failures, created_at`,
      [now.toISOString(), new Date(now.getTime() + claimSeconds * 1000).toISOString(), this.batchSize],
    );
    return result.rows.map((row) => EventRow.parse(row));
  }

  private failureOutcome(row: EventRow, error: unknown): Outcome {
    if (error instanceof SlackRateLimited) return { kind: "later", seconds: error.retryAfterSeconds };
    const code = error instanceof SlackApiError ? error.code : "unknown";
    this.log(`polen-org: a Slack request failed (${code})`);
    if (row.failures + 1 >= maxFailures) return { kind: "finished", outcome: `error_${code}`, status: "failed" };
    return { kind: "later", seconds: 2 ** row.failures * 5, failed: true };
  }

  private async begin(row: EventRow, app: SlackWorkerApp, api: SlackWebApi): Promise<Outcome> {
    const age = this.now() - row.created_at.getTime();
    if (age > staleQueuedMs) return { kind: "finished", outcome: "stale", status: "failed" };
    const user = await api.user(row.user_id);
    if (user.bot || user.deleted) return { kind: "finished", outcome: "ignored", status: "done" };
    const outside =
      user.stranger || user.teamId !== app.teamId || (row.user_team_id !== null && row.user_team_id !== app.teamId);
    if (outside) {
      await this.reply(row, api, this.defaultLocale, "slack.outside", null);
      return { kind: "finished", outcome: "outside", status: "done" };
    }
    const person = await this.personFor(user);
    if (!person) {
      await this.reply(
        row,
        api,
        this.defaultLocale,
        this.publicUrl ? "slack.noAccount" : "slack.noAccountNoLink",
        null,
      );
      return { kind: "finished", outcome: "no_account", status: "done" };
    }
    const names = await this.namesFor(api, mentionedIds(row.text), app.botUserId);
    const text = readableSlackText(row.text, names, app.botUserId).slice(0, maxSlackRequestChars);
    if (!text) {
      await this.reply(row, api, person.locale, "slack.empty", null);
      return { kind: "finished", outcome: "empty", status: "done" };
    }
    const context = row.thread_ts ? await this.threadContext(row, app, api) : { messages: [], rootText: null };
    const turn: SlackTurnStart = {
      requestId: requestIdOf(row),
      threadKey: `${row.team_id}:${row.channel_id}:${rootOf(row)}`,
      place: row.kind === "direct" ? "direct" : "channel",
      text,
      title: titleOf(context.rootText ?? text),
      thread: context.messages,
    };
    if (age > startDeadlineMs) {
      await this.reply(row, api, person.locale, "slack.failed.unavailable", null);
      return { kind: "finished", outcome: "start_timeout", status: "failed" };
    }
    await api.react(row.channel_id, row.message_ts, workingReaction, true);
    const answer = await this.turns.start(slackPerson(person), turn);
    return this.afterStart(row, api, person, answer);
  }

  private async afterStart(
    row: EventRow,
    api: SlackWebApi,
    person: Person,
    answer: GatewayTurnAnswer,
  ): Promise<Outcome> {
    switch (answer.kind) {
      case "status":
        return { kind: "started", person, requestId: answer.status.requestId };
      case "starting":
        return { kind: "later", seconds: startingRetrySeconds };
      case "busy":
        return { kind: "later", seconds: busyRetrySeconds };
      case "no_computer":
        await this.finishReaction(row, api);
        await this.reply(row, api, person.locale, this.publicUrl ? "slack.noAccount" : "slack.noAccountNoLink", null);
        return { kind: "finished", outcome: "no_computer", status: "done" };
      case "unavailable":
        return { kind: "later", seconds: startingRetrySeconds, failed: true };
      case "refused":
        await this.finishReaction(row, api);
        await this.reply(row, api, person.locale, "slack.failed.generic", null);
        return { kind: "finished", outcome: `refused_${answer.code}`, status: "failed" };
    }
  }

  private async follow(row: EventRow, api: SlackWebApi): Promise<Outcome> {
    const person = row.person_id ? await this.personById(row.person_id) : null;
    if (!person || !row.request_id) {
      await this.finishReaction(row, api);
      return { kind: "finished", outcome: "no_account", status: "failed" };
    }
    const answer = await this.turns.status(slackPerson(person), row.request_id);
    if (answer.kind === "starting" || answer.kind === "busy") return { kind: "polling", seconds: startingRetrySeconds };
    if (answer.kind === "unavailable") return { kind: "later", seconds: startingRetrySeconds, failed: true };
    if (answer.kind !== "status") {
      await this.finishReaction(row, api);
      await this.reply(row, api, person.locale, "slack.failed.generic", null);
      return { kind: "finished", outcome: `refused_${answer.kind}`, status: "failed" };
    }
    return this.deliver(row, api, person, answer.status);
  }

  private async deliver(row: EventRow, api: SlackWebApi, person: Person, status: SlackTurnStatus): Promise<Outcome> {
    const link = this.conversationLink(status.conversationPath, person.locale);
    if (status.state === "running" || status.state === "waiting_approval") {
      const startedAt = row.started_at?.getTime() ?? this.now();
      if (this.now() - startedAt > answerDeadlineMs) {
        await this.finishReaction(row, api);
        await this.reply(row, api, person.locale, "slack.failed.timeout", link);
        return { kind: "finished", outcome: "answer_timeout", status: "failed" };
      }
      if (status.state === "waiting_approval" && !row.approval_noticed) {
        await this.reply(row, api, person.locale, "slack.approval", link);
        return { kind: "polling", seconds: laterPollSeconds, approvalNoticed: true };
      }
      return {
        kind: "polling",
        seconds: this.now() - startedAt < quickPollWindowMs ? firstPollSeconds : laterPollSeconds,
      };
    }
    await this.finishReaction(row, api);
    if (status.state === "failed") {
      await this.reply(row, api, person.locale, failureKey(status.errorCode), link);
      return { kind: "finished", outcome: `failed_${status.errorCode ?? "unknown"}`, status: "failed" };
    }
    if (!status.answer) return { kind: "finished", outcome: "silent", status: "done" };
    const answer = `${markdownToSlack(status.answer)}${link ? `\n\n${link}` : ""}`;
    if (row.kind === "direct" || !status.usedData) {
      await api.post({ channel: row.channel_id, text: answer, threadTs: rootOf(row) });
      return { kind: "finished", outcome: status.usedData ? "answered_private" : "answered", status: "done" };
    }
    const permalink = await api.permalink(row.channel_id, row.message_ts);
    const header = permalink
      ? translate(person.locale, "slack.privateHeader", {
          link: slackLink(permalink, translate(person.locale, "slack.privateHeaderNoLink")),
        })
      : translate(person.locale, "slack.privateHeaderNoLink");
    const direct = await api.directChannel(row.user_id);
    await api.post({ channel: direct, text: `${header}\n\n${answer}`, threadTs: null });
    await api.post({
      channel: row.channel_id,
      text: translate(this.defaultLocale, "slack.privateNotice", { person: `<@${row.user_id}>` }),
      threadTs: rootOf(row),
    });
    return { kind: "finished", outcome: "answered_direct", status: "done" };
  }

  private async save(row: EventRow, outcome: Outcome): Promise<void> {
    const at = (seconds: number) => new Date(this.now() + seconds * 1000).toISOString();
    if (outcome.kind === "later") {
      await this.sql.query("UPDATE org_slack_events SET next_attempt_at = $2, failures = failures + $3 WHERE id = $1", [
        row.id,
        at(outcome.seconds),
        outcome.failed ? 1 : 0,
      ]);
      return;
    }
    if (outcome.kind === "polling") {
      await this.sql.query(
        `UPDATE org_slack_events SET next_attempt_at = $2, approval_noticed = approval_noticed OR $3 WHERE id = $1`,
        [row.id, at(outcome.seconds), outcome.approvalNoticed ?? false],
      );
      return;
    }
    if (outcome.kind === "started") {
      await this.sql.query(
        `UPDATE org_slack_events SET status = 'running', person_id = $2, request_id = $3, started_at = $4,
           next_attempt_at = $5, failures = 0 WHERE id = $1`,
        [row.id, outcome.person.id, outcome.requestId, new Date(this.now()).toISOString(), at(firstPollSeconds)],
      );
      return;
    }
    await this.sql.query(
      "UPDATE org_slack_events SET status = $2, outcome = $3, text = '', next_attempt_at = $4 WHERE id = $1",
      [row.id, outcome.status, outcome.outcome, new Date(this.now()).toISOString()],
    );
  }

  private async threadContext(
    row: EventRow,
    app: SlackWorkerApp,
    api: SlackWebApi,
  ): Promise<{ messages: SlackThreadMessage[]; rootText: string | null }> {
    if (!row.thread_ts) return { messages: [], rootText: null };
    const previous = await this.sql.query<{ message_ts: string }>(
      `SELECT message_ts FROM org_slack_events
       WHERE channel_id = $1 AND thread_ts = $2 AND user_id = $3 AND status = 'done' AND message_ts < $4
         AND outcome LIKE 'answered%'
       ORDER BY message_ts DESC LIMIT 1`,
      [row.channel_id, row.thread_ts, row.user_id, row.message_ts],
    );
    const after = previous.rows[0]?.message_ts ?? null;
    const all = await api.thread(row.channel_id, row.thread_ts);
    const root = all.find((entry) => entry.ts === row.thread_ts) ?? null;
    const entries = all.filter(
      (entry) => tsBefore(entry.ts, row.message_ts) && (after === null || tsBefore(after, entry.ts)),
    );
    const recent = entries.slice(-maxSlackThreadMessages);
    const ids = [...recent, ...(root ? [root] : [])].flatMap((entry) => [
      ...(entry.userId ? [entry.userId] : []),
      ...mentionedIds(entry.text),
    ]);
    const names = await this.namesFor(api, ids, app.botUserId);
    const rootText = root ? readableSlackText(root.text, names, app.botUserId) || null : null;
    const messages = recent.flatMap((entry) => {
      const text = readableSlackText(entry.text, names, app.botUserId).slice(0, maxSlackThreadMessageChars);
      if (!text) return [];
      const author =
        entry.userId === app.botUserId || (entry.bot && !entry.userId)
          ? brand.name
          : (names.get(entry.userId ?? "") ?? entry.userId ?? brand.name);
      return [{ author: author.slice(0, 120), text }];
    });
    return { messages, rootText };
  }

  private async namesFor(api: SlackWebApi, ids: readonly string[], botUserId: string): Promise<Map<string, string>> {
    const names = new Map<string, string>([[botUserId, brand.name]]);
    for (const id of [...new Set(ids)].filter((item) => item !== botUserId).slice(0, maxNamesLooked)) {
      try {
        names.set(id, (await api.user(id)).name);
      } catch (error) {
        if (error instanceof SlackRateLimited) throw error;
      }
    }
    return names;
  }

  private async personFor(user: SlackUser): Promise<Person | null> {
    if (!user.email) return null;
    const domain = user.email.slice(user.email.lastIndexOf("@") + 1);
    if (!this.allowedDomains.includes(domain)) return null;
    const result = await this.sql.query(
      `SELECT p.id, p.email, p.sub, p.active, s.locale FROM org_people p
       LEFT JOIN org_notification_settings s ON s.person_id = p.id
       WHERE lower(p.email) = $1 AND NOT EXISTS (SELECT 1 FROM org_agents agent WHERE agent.id = p.id)`,
      [user.email],
    );
    return this.usablePerson(result.rows[0]);
  }

  private async personById(id: string): Promise<Person | null> {
    const result = await this.sql.query(
      `SELECT p.id, p.email, p.sub, p.active, s.locale FROM org_people p
       LEFT JOIN org_notification_settings s ON s.person_id = p.id
       WHERE p.id = $1 AND NOT EXISTS (SELECT 1 FROM org_agents agent WHERE agent.id = p.id)`,
      [id],
    );
    return this.usablePerson(result.rows[0]);
  }

  private usablePerson(row: unknown): Person | null {
    const parsed = PersonRow.safeParse(row);
    if (!parsed.success || !parsed.data.active || !parsed.data.sub) return null;
    return {
      id: parsed.data.id,
      email: parsed.data.email,
      sub: parsed.data.sub,
      locale: parsed.data.locale ?? this.defaultLocale,
    };
  }

  private async localeOf(row: EventRow): Promise<MailLocale> {
    if (!row.person_id) return this.defaultLocale;
    return (await this.personById(row.person_id))?.locale ?? this.defaultLocale;
  }

  private conversationLink(path: string, locale: MailLocale): string | null {
    if (!this.publicUrl) return null;
    return slackLink(
      new URL(path, this.publicUrl).toString(),
      translate(locale, "slack.openConversation", { brand: brand.name }),
    );
  }

  private async reply(
    row: EventRow,
    api: SlackWebApi,
    locale: MailLocale,
    key: MessageKey,
    link: string | null,
  ): Promise<void> {
    const text = slackPlain(
      translate(locale, key, {
        brand: brand.name,
        company: this.company,
        link: "\u0001",
      }),
    ).replace("\u0001", link ?? (this.publicUrl ? slackLink(this.publicUrl, this.publicUrl) : ""));
    if (row.kind === "direct") {
      await api.post({ channel: row.channel_id, text, threadTs: rootOf(row) });
      return;
    }
    await api.postToPerson({ channel: row.channel_id, userId: row.user_id, text, threadTs: rootOf(row) });
  }

  private async replyAfterFailure(row: EventRow, api: SlackWebApi): Promise<void> {
    try {
      await this.finishReaction(row, api);
      await this.reply(row, api, await this.localeOf(row), "slack.failed.generic", null);
    } catch {
      this.log("polen-org: a Slack reply could not be sent");
    }
  }

  private async finishReaction(row: EventRow, api: SlackWebApi): Promise<void> {
    await api.react(row.channel_id, row.message_ts, workingReaction, false);
  }
}

function titleOf(text: string): string | undefined {
  const line = (text.split("\n").find((item) => item.trim()) ?? "").replace(/\s+/g, " ").trim();
  if (!line) return undefined;
  return line.length > titleChars ? `${line.slice(0, titleChars - 1).trimEnd()}…` : line;
}

function requestIdOf(row: EventRow): string {
  return `slack_${row.id}`.slice(0, 64);
}

function rootOf(row: EventRow): string {
  return row.thread_ts ?? row.message_ts;
}

function slackPerson(person: Person): SlackPerson {
  return { sub: person.sub, email: person.email };
}

function tsBefore(left: string, right: string): boolean {
  const [leftSeconds = "0", leftFraction = "0"] = left.split(".");
  const [rightSeconds = "0", rightFraction = "0"] = right.split(".");
  if (leftSeconds !== rightSeconds) return Number(leftSeconds) < Number(rightSeconds);
  return leftFraction.padEnd(8, "0") < rightFraction.padEnd(8, "0");
}

function failureKey(code: string | null): MessageKey {
  if (code === "limit_reached") return "slack.failed.limit";
  if (code === "spend_limit") return "slack.failed.spend";
  if (code === "no_connection") return "slack.failed.noConnection";
  if (code === "stopped") return "slack.failed.stopped";
  return "slack.failed.generic";
}
