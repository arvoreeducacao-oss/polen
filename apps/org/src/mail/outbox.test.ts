import { afterEach, describe, expect, it } from "vitest";
import type { Database } from "@polen/service";
import { openMigratedDatabase } from "@polen/service/testing";
import { migrateOrg } from "../migrations.ts";
import { MailOutbox, enqueueMail, maxMailAttempts, pruneMailOutbox, retryDelaySeconds } from "./outbox.ts";
import { SmtpError, type MailEnvelope } from "./smtp.ts";

const databases: Database[] = [];

afterEach(async () => {
  for (const database of databases.splice(0)) await database.close();
});

const from = "polen@northwind.example";
const domains = ["northwind.example"];

async function setup() {
  const database = await openMigratedDatabase("org", migrateOrg);
  databases.push(database);
  await database.query("INSERT INTO org_people (id, email) VALUES ('person-iara', 'iara@northwind.example')");
  let clock = Date.parse("2026-11-26T12:00:00Z");
  const sent: MailEnvelope[] = [];
  let failWith: Error | null = null;
  const lines: string[] = [];
  const outbox = new MailOutbox({
    sql: database,
    transport: {
      send: async (envelope) => {
        if (failWith) throw failWith;
        sent.push(envelope);
      },
    },
    fromAddress: from,
    allowedDomains: domains,
    now: () => clock,
    log: (line) => lines.push(line),
  });
  const queue = (dedupeKey: string, recipient = "iara@northwind.example") =>
    enqueueMail(
      database,
      {
        dedupeKey,
        personId: "person-iara",
        topic: "shared",
        recipient,
        fromName: "Moss · Northwind",
        mail: { subject: "Shared with you", text: "Open in Moss", html: "<p>Open in Moss</p>" },
      },
      from,
      new Date(clock),
    );
  const rows = async () =>
    (
      await database.query<{ status: string; attempts: number; last_error: string | null; html_body: string }>(
        "SELECT status, attempts, last_error, html_body FROM org_mail_outbox ORDER BY dedupe_key",
      )
    ).rows;
  return {
    database,
    outbox,
    sent,
    lines,
    queue,
    rows,
    advance: (seconds: number) => {
      clock += seconds * 1000;
    },
    failNext: (error: Error | null) => {
      failWith = error;
    },
  };
}

describe("the mail outbox", () => {
  it("sends each queued e-mail once, even when the same event arrives twice", async () => {
    const { outbox, sent, queue, rows } = await setup();
    expect(await queue("drive_shared:item:editor:person-iara")).toBe(true);
    expect(await queue("drive_shared:item:editor:person-iara")).toBe(false);
    expect(await outbox.deliverDue()).toEqual({ sent: 1, retried: 0, failed: 0 });
    expect(await outbox.deliverDue()).toEqual({ sent: 0, retried: 0, failed: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("iara@northwind.example");
    expect(sent[0]?.message).toContain("Message-ID: <");
    expect(await rows()).toEqual([{ status: "sent", attempts: 1, last_error: null, html_body: "" }]);
  });

  it("keeps the e-mail when the provider is down and sends it later with the same message id", async () => {
    const { outbox, sent, queue, rows, advance, failNext, lines } = await setup();
    await queue("spend_warning:2026-11:person-iara");
    failNext(new SmtpError("connect", null));
    expect(await outbox.deliverDue()).toEqual({ sent: 0, retried: 1, failed: 0 });
    expect(await rows()).toMatchObject([{ status: "pending", attempts: 1, last_error: "connect" }]);
    expect(lines.join("\n")).not.toContain("iara@");

    failNext(null);
    expect(await outbox.deliverDue()).toEqual({ sent: 0, retried: 0, failed: 0 });
    advance(retryDelaySeconds(1));
    expect(await outbox.deliverDue()).toEqual({ sent: 1, retried: 0, failed: 0 });
    expect(sent).toHaveLength(1);
  });

  it("gives up on a refused address at once, and on anything else after the last attempt", async () => {
    const { outbox, queue, rows, advance, failNext } = await setup();
    await queue("one");
    failNext(new SmtpError("recipient", 550));
    expect(await outbox.deliverDue()).toEqual({ sent: 0, retried: 0, failed: 1 });
    expect(await rows()).toMatchObject([{ status: "failed", last_error: "recipient_550", html_body: "" }]);

    await queue("two");
    failNext(new SmtpError("greeting", 421));
    for (let attempt = 1; attempt < maxMailAttempts; attempt += 1) {
      expect((await outbox.deliverDue()).retried).toBe(1);
      advance(retryDelaySeconds(attempt));
    }
    expect((await outbox.deliverDue()).failed).toBe(1);
    expect((await rows())[1]).toMatchObject({ status: "failed", attempts: maxMailAttempts });
  });

  it("never sends outside the company's domains", async () => {
    const { outbox, sent, queue, rows } = await setup();
    await queue("outsider", "mallory@elsewhere.example");
    expect(await outbox.deliverDue()).toEqual({ sent: 0, retried: 0, failed: 1 });
    expect(sent).toEqual([]);
    expect(await rows()).toMatchObject([{ status: "failed", last_error: "not_allowed" }]);
  });

  it("does not hand the same e-mail to two workers", async () => {
    const { database, outbox, sent, queue } = await setup();
    await queue("shared-once");
    const second = new MailOutbox({
      sql: database,
      transport: { send: async (envelope) => void sent.push(envelope) },
      fromAddress: from,
      allowedDomains: domains,
      now: () => Date.parse("2026-11-26T12:00:00Z"),
      log: () => undefined,
    });
    await Promise.all([outbox.deliverDue(), second.deliverDue()]);
    expect(sent).toHaveLength(1);
  });

  it("backs off up to an hour", () => {
    expect([1, 2, 3, 7, 12].map(retryDelaySeconds)).toEqual([60, 120, 240, 3600, 3600]);
  });

  it("forgets finished e-mails after a month and keeps pending ones", async () => {
    const { database, outbox, queue } = await setup();
    await queue("old");
    await outbox.deliverDue();
    await queue("waiting");
    expect(await pruneMailOutbox(database, new Date("2026-12-10T00:00:00Z"))).toBe(0);
    expect(await pruneMailOutbox(database, new Date("2027-01-10T00:00:00Z"))).toBe(1);
    expect((await database.query("SELECT dedupe_key FROM org_mail_outbox")).rows).toEqual([{ dedupe_key: "waiting" }]);
  });
});
