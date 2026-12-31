import { afterEach, describe, expect, it } from "vitest";
import { deriveServiceKey } from "@polen/identity";
import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import { MyEmailNotifications, notificationsPath, type ServiceNotification } from "@polen/shared";
import { openTestOrg, type TestOrg } from "./test-org.ts";
import { meterPrice, recordUsage } from "./usage.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

async function setup(options: { mail?: boolean } = {}) {
  const org = await openTestOrg({
    people: ["iara", "caio", "rafael"],
    outsiders: ["mallory"],
    mail: options.mail ?? true,
    now: () => Date.parse("2026-11-26T12:00:00Z"),
  });
  orgs.push(org);
  for (const who of ["iara", "caio", "rafael"]) await org.call(who, "GET", "/me");
  await org.database.query(
    "INSERT INTO org_people (id, email) VALUES ('person-mallory', 'mallory@elsewhere.example.com')",
  );
  const post = (event: unknown, service: "drive" | "org" | "gateway" = "drive") => {
    const body = JSON.stringify(event);
    return org.request(notificationsPath, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        ...deviceHeaders(
          signDeviceCall({
            key: deriveServiceKey(org.master, service),
            device: { kind: "service", name: service },
            method: "POST",
            target: notificationsPath,
            body,
          }),
        ),
      },
    });
  };
  const queued = async () =>
    (
      await org.database.query<{ recipient: string; topic: string; subject: string; text_body: string }>(
        "SELECT recipient, topic, subject, text_body FROM org_mail_outbox ORDER BY recipient",
      )
    ).rows;
  return { org, post, queued };
}

const rafael = { email: "rafael@northwind.example.com", name: "Rafael Lima" };
const folder = { id: "folder1234", title: "Q3 planning", kind: "folder" as const };

const shared = (recipients: string[]): ServiceNotification => ({
  kind: "drive_shared",
  actor: rafael,
  item: folder,
  role: "editor",
  recipients,
});

describe("the person's e-mail choices", () => {
  it("start all on, save one at a time, and remember the language", async () => {
    const { org } = await setup();
    const first = MyEmailNotifications.parse((await org.call("iara", "GET", "/me/notifications")).json);
    expect(first).toEqual({
      email: "iara@northwind.example.com",
      available: true,
      choices: { shared: true, comments: true, spend: true, devices: true },
      locale: null,
    });
    const saved = MyEmailNotifications.parse(
      (await org.call("iara", "PUT", "/me/notifications", { devices: false, locale: "pt-BR" })).json,
    );
    expect(saved.choices).toEqual({ shared: true, comments: true, spend: true, devices: false });
    expect(saved.locale).toBe("pt-BR");
    expect((await org.call("iara", "PUT", "/me/notifications", { shared: "yes" })).status).toBe(400);
    expect((await org.call("iara", "PUT", "/me/notifications", {})).status).toBe(400);
    expect((await org.call("iara", "PUT", "/me/notifications", { locale: "fr" })).status).toBe(400);
  });

  it("say when the company has not set up e-mail", async () => {
    const { org } = await setup({ mail: false });
    expect(MyEmailNotifications.parse((await org.call("iara", "GET", "/me/notifications")).json).available).toBe(false);
  });
});

describe("notifications from the Drive", () => {
  it("queue one e-mail per person who wants it, never to the sharer or outside the company", async () => {
    const { org, post, queued } = await setup();
    await org.call("caio", "PUT", "/me/notifications", { shared: false });
    const response = await post(
      shared([
        "iara@northwind.example.com",
        "CAIO@northwind.example.com",
        "rafael@northwind.example.com",
        "mallory@elsewhere.example.com",
        "nobody@northwind.example.com",
      ]),
    );
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ queued: 1 });
    const rows = await queued();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      recipient: "iara@northwind.example.com",
      topic: "shared",
      subject: 'Rafael Lima shared "Q3 planning" with you',
    });
    expect(rows[0]?.text_body).toContain("https://polen.northwind.example.com/drive/f/folder1234");

    expect(await (await post(shared(["iara@northwind.example.com"]))).json()).toEqual({ queued: 0 });
  });

  it("write in each person's language", async () => {
    const { org, post, queued } = await setup();
    await org.call("iara", "PUT", "/me/notifications", { locale: "pt-BR" });
    await post({
      kind: "drive_comment",
      actor: rafael,
      item: { id: "chat12345", title: "Churn by plan", kind: "conversation" },
      commentId: "comment1234",
      recipients: [
        { email: "iara@northwind.example.com", reason: "mention" },
        { email: "caio@northwind.example.com", reason: "reply" },
      ],
    });
    const rows = await queued();
    expect(rows.map((row) => [row.recipient, row.subject])).toEqual([
      ["caio@northwind.example.com", 'Rafael Lima replied to your comment on "Churn by plan"'],
      ["iara@northwind.example.com", 'Rafael Lima mencionou você em "Churn by plan"'],
    ]);
  });

  it("mail the people mentioned in a document once per version, in their language", async () => {
    const { org, post, queued } = await setup();
    await org.call("iara", "PUT", "/me/notifications", { locale: "pt-BR" });
    const mention = {
      kind: "drive_mention",
      actor: rafael,
      item: { id: "doc123456", title: "Retest plan", kind: "artifact" },
      version: 4,
      recipients: ["iara@northwind.example.com", "caio@northwind.example.com"],
    };
    await post(mention);
    await post(mention);
    const rows = await queued();
    expect(rows.map((row) => [row.recipient, row.subject])).toEqual([
      ["caio@northwind.example.com", 'Rafael Lima mentioned you on "Retest plan"'],
      ["iara@northwind.example.com", 'Rafael Lima mencionou você em "Retest plan"'],
    ]);
  });

  it("mail the people who can share when someone asks for access, once a day, with the share dialog open", async () => {
    const { org, post, queued } = await setup();
    await org.call("iara", "PUT", "/me/notifications", { locale: "pt-BR" });
    const request = {
      kind: "drive_access_requested",
      actor: rafael,
      item: { id: "doc123456", title: "Retest plan", kind: "artifact" },
      role: "editor",
      recipients: ["iara@northwind.example.com", "caio@northwind.example.com"],
    };
    expect(await (await post(request)).json()).toEqual({ queued: 2 });
    expect(await (await post(request)).json()).toEqual({ queued: 0 });
    const rows = await queued();
    expect(rows.map((row) => [row.recipient, row.topic, row.subject])).toEqual([
      ["caio@northwind.example.com", "shared", 'Rafael Lima asked for access to "Retest plan"'],
      ["iara@northwind.example.com", "shared", 'Rafael Lima pediu acesso a "Retest plan"'],
    ]);
    expect(rows[0]?.text_body).toContain("https://polen.northwind.example.com/drive/i/doc123456?share=requests");
  });

  it("refuse unsigned calls, other services and events the Drive does not own", async () => {
    const { org, post } = await setup();
    const unsigned = await org.request(notificationsPath, {
      method: "POST",
      body: JSON.stringify(shared(["iara@northwind.example.com"])),
    });
    expect(unsigned.status).toBe(401);
    expect((await post(shared(["iara@northwind.example.com"]), "org")).status).toBe(401);
    const device = await post({
      kind: "device_linked",
      email: "iara@northwind.example.com",
      device: { id: "desktop:dev_0123456789abcdef", kind: "desktop", name: "MacBook Pro" },
      at: "2026-11-26T12:00:00Z",
    });
    expect(device.status).toBe(403);
    expect((await post({ kind: "drive_shared", recipients: [] })).status).toBe(400);
  });

  it("accept the call and queue nothing while e-mail is off", async () => {
    const { post, queued } = await setup({ mail: false });
    const response = await post(shared(["iara@northwind.example.com"]));
    expect(response.status).toBe(202);
    expect(await queued()).toEqual([]);
  });
});

describe("notifications from the gateway", () => {
  it("warn about a new desktop or phone, and cannot speak for the Drive or read the directory", async () => {
    const { org, post, queued } = await setup();
    const linked = {
      kind: "device_linked",
      email: "iara@northwind.example.com",
      device: { id: "desktop:dev_0123456789abcdef", kind: "desktop", name: "MacBook Pro" },
      at: "2026-11-26T13:42:00Z",
    };
    expect(await (await post(linked, "gateway")).json()).toEqual({ queued: 1 });
    const rows = await queued();
    expect(rows[0]).toMatchObject({ topic: "devices", subject: "A desktop was linked to your account" });
    expect(rows[0]?.text_body).toContain("https://polen.northwind.example.com/settings/devices");
    expect((await post(shared(["iara@northwind.example.com"]), "gateway")).status).toBe(403);
    const directory = "/org/internal/directory?after=0";
    const asGateway = await org.request(directory, {
      headers: {
        ...deviceHeaders(
          signDeviceCall({
            key: deriveServiceKey(org.master, "gateway"),
            device: { kind: "service", name: "gateway" },
            method: "GET",
            target: directory,
            body: "",
          }),
        ),
      },
    });
    expect(asGateway.status).toBe(401);
  });
});

describe("the AI limit e-mails", () => {
  it("go once at the warning and once at the limit, with the date it comes back", async () => {
    const { org, queued } = await setup();
    const person = await org.database.query<{ id: string }>("SELECT id FROM org_people WHERE email = $1", [
      "iara@northwind.example.com",
    ]);
    const personId = person.rows[0]?.id ?? "";
    const spend = (inputTokens: number) =>
      recordUsage(org.database, {
        personId,
        personLabel: "Iara",
        limit: { limitMicros: 1000, source: "default", groupId: null, groupTotalMicros: null },
        connectionId: "conn-1",
        price: meterPrice({ inputMicrosPerMillion: 1_000_000, outputMicrosPerMillion: 0 }, undefined),
        model: "claude-sonnet-5-5",
        engine: "chat",
        incognitoId: null,
        tokenId: "token-1",
        usage: { inputTokens, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
        estimated: false,
        timeZone: "UTC",
        now: Date.parse("2026-11-26T12:00:00Z"),
        notifier: org.notifier,
      });
    await spend(500);
    expect(await queued()).toEqual([]);
    await spend(350);
    await spend(10);
    await spend(200);
    const rows = await queued();
    expect(rows.map((row) => row.subject).sort()).toEqual([
      "You've reached your AI limit this month",
      "You've used 80% of your AI limit this month",
    ]);
    expect(rows.every((row) => row.text_body.includes("December 1, 2026"))).toBe(true);
  });
});
