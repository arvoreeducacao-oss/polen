import { afterEach, describe, expect, it } from "vitest";
import { CompanyChatDetail, CompanyChatPage, CompanyEventPage, MyCompany, defaultCompanyPolicies } from "@polen/shared";
import { purgeExpiredContent } from "./chats.ts";
import { openTestOrg, recordedTraces, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();

function message(id: string, at: string, extra: Record<string, unknown> = {}) {
  return { id, role: "user", at, text: `Message ${id}`, steps: [], files: [], model: null, costMicros: null, ...extra };
}

async function setup(traces?: ReturnType<typeof recordedTraces>) {
  const org = await openTestOrg({
    people: ["iara", "caio", "davi"],
    fixedAdmins: ["davi"],
    ...(traces ? { traces } : {}),
  });
  orgs.push(org);
  const me = async (who: string) => MyCompany.parse((await org.call(who, "GET", "/me")).json);
  const iara = (await me("iara")).person.id;
  const caio = (await me("caio")).person.id;
  await me("davi");
  const upload = (who: string, chat: Record<string, unknown>) =>
    org.call(who, "POST", "/engine/chats", { chats: [chat] });
  return { org, iara, caio, upload };
}

const invoiceChat = {
  chatId: "chat-invoices",
  title: "Fix rounding in invoice totals",
  place: { kind: "repo", name: "billing-api" },
  startedAt: day(-1),
  engine: "claude_code",
  messages: [
    message("m1", day(-1)),
    message("m2", day(-1), {
      role: "assistant",
      files: [{ name: "totals.ts", size: 120 }],
      model: { label: "Claude Code", source: "plan" },
      costMicros: 0,
    }),
  ],
};

describe("the chat log", () => {
  it("keeps each normal chat with its messages, once, under the person who signed the call", async () => {
    const { org, iara, upload } = await setup();
    expect((await upload("iara", invoiceChat)).json).toEqual({ accepted: 1 });
    expect(
      (await upload("iara", { ...invoiceChat, messages: [...invoiceChat.messages, message("m3", day(0))] })).json,
    ).toEqual({
      accepted: 1,
    });
    expect((await upload("iara", { ...invoiceChat, personId: "someone-else-1" })).status).toBe(400);
    expect((await org.call("iara", "GET", "/admin/audit/chats")).status).toBe(403);

    const page = CompanyChatPage.parse((await org.call("davi", "GET", "/admin/audit/chats")).json);
    expect(page.entries).toHaveLength(1);
    expect(page.entries[0]).toMatchObject({
      person: { id: iara, email: "iara@northwind.example.com" },
      device: { kind: "computer", name: "moss-iara" },
      title: "Fix rounding in invoice totals",
      place: { kind: "repo", name: "billing-api" },
      engine: "claude_code",
      messages: 3,
      files: 1,
      model: { label: "Claude Code", source: "plan" },
      costMicros: 0,
      incognito: false,
      content: "kept",
    });

    const id = page.entries[0]?.id ?? "";
    const detail = CompanyChatDetail.parse((await org.call("davi", "GET", `/admin/audit/chats/${id}`)).json);
    expect(detail.messages.map((item) => item.id)).toEqual(["m1", "m2", "m3"]);
    expect(detail.messages[1]?.files).toEqual([{ name: "totals.ts", size: 120 }]);
    const events = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?category=access")).json);
    expect(events.events[0]).toMatchObject({
      action: "chat_viewed",
      object: { kind: "chat", id, label: "Fix rounding in invoice totals" },
      detail: { owner: "iara@northwind.example.com" },
    });
  });

  it("adds the company key's metered cost of the chat to what the engine reported", async () => {
    const { org, iara, upload } = await setup();
    await upload("iara", invoiceChat);
    await org.database.query(
      `INSERT INTO org_proxy_tokens (id, token_hash, person_id, device_id, engine, connection_id, session_id, expires_at)
       VALUES ('token-chat-1', 'hash-1', $1, 'computer:moss-iara', 'claude_code', 'conn-1', 'chat-invoices', now() + interval '1 hour')`,
      [iara],
    );
    await org.database.query(
      `INSERT INTO org_usage (month, day, person_id, connection_id, model, engine, cost_micros, priced, token_id)
       VALUES ('2026-11', '2026-11-25', $1, 'conn-1', 'claude-sonnet-5-5', 'claude_code', 7000, true, 'token-chat-1')`,
      [iara],
    );
    const page = CompanyChatPage.parse((await org.call("davi", "GET", "/admin/audit/chats")).json);
    expect(page.entries[0]?.costMicros).toBe(7000);
  });

  it("keeps only who, when, model and cost of an incognito chat, and never opens it", async () => {
    const { org, caio, upload } = await setup();
    await upload("iara", invoiceChat);
    const incognito = await org.call("caio", "POST", "/engine/incognito", {
      sessions: [
        {
          id: "incognito-session-1",
          startedAt: day(0),
          endedAt: day(0),
          messages: 6,
          models: [{ label: "Sonnet 5.5", source: "company" }],
          costMicros: null,
        },
      ],
    });
    expect(incognito.json).toEqual({ accepted: 1 });
    await org.database.query(
      `INSERT INTO org_usage (month, day, person_id, connection_id, model, engine, incognito_id, cost_micros, priced, token_id)
       VALUES ('2026-11', '2026-11-25', $1, 'conn-1', 'claude-sonnet-5-5', 'chat', 'incognito-session-1', 46000, true, 'token-2')`,
      [caio],
    );
    const page = CompanyChatPage.parse((await org.call("davi", "GET", "/admin/audit/chats")).json);
    const entry = page.entries.find((item) => item.incognito);
    expect(entry).toMatchObject({
      person: { id: caio },
      title: null,
      place: null,
      messages: 6,
      model: { label: "Sonnet 5.5", source: "company" },
      costMicros: 46000,
      content: "none",
    });
    expect((await org.call("davi", "GET", `/admin/audit/chats/${entry?.id ?? ""}`)).status).toBe(404);
    const without = CompanyChatPage.parse((await org.call("davi", "GET", "/admin/audit/chats?incognito=false")).json);
    expect(without.entries.every((item) => !item.incognito)).toBe(true);
    expect(
      (await org.call("caio", "POST", "/engine/chats", { chats: [{ ...invoiceChat, chatId: "incognito-session-1" }] }))
        .status,
    ).toBe(403);
  });

  it("traces each new message of a kept chat once, by its numbers only, and never an incognito one", async () => {
    const traces = recordedTraces();
    const { org, upload } = await setup(traces);
    await upload("iara", invoiceChat);
    await org.call("caio", "POST", "/engine/incognito", {
      sessions: [
        {
          id: "incognito-session-1",
          startedAt: day(0),
          endedAt: day(0),
          messages: 2,
          models: [{ label: "Sonnet 5.5", source: "company" }],
          costMicros: null,
        },
      ],
    });
    expect((await upload("iara", { ...invoiceChat, personId: "someone-else-1" })).status).toBe(400);

    const page = CompanyChatPage.parse((await org.call("davi", "GET", "/admin/audit/chats")).json);
    const kept = page.entries.find((item) => !item.incognito);
    expect(traces.chats).toHaveLength(1);
    expect(traces.chats[0]).toMatchObject({
      chatId: kept?.id,
      userEmail: "iara@northwind.example.com",
      engine: "claude_code",
      device: "computer",
    });
    expect(traces.chats[0]?.messages[1]).toMatchObject({
      id: "m2",
      role: "assistant",
      files: 1,
      model: { label: "Claude Code", source: "plan" },
      costMicros: 0,
    });
    await upload("iara", { ...invoiceChat, messages: [...invoiceChat.messages, message("m3", day(0))] });
    expect(traces.chats).toHaveLength(2);
    expect(traces.chats[1]?.messages.map((item) => item.id)).toEqual(["m3"]);
    await upload("iara", invoiceChat);
    expect(traces.chats).toHaveLength(2);
    const sent = JSON.stringify(traces.chats);
    expect(sent).not.toContain("Message m1");
    expect(sent).not.toContain("Fix rounding");
    expect(sent).not.toContain("totals.ts");
    expect(sent).not.toContain("billing-api");
  });

  it("removes content past the retention, keeps the line, and logs the purge", async () => {
    const { org, upload } = await setup();
    await upload("iara", {
      ...invoiceChat,
      startedAt: day(-40),
      messages: [message("old-1", day(-40)), message("old-2", day(-39))],
    });
    await upload("iara", {
      ...invoiceChat,
      chatId: "chat-recent",
      title: "Recent",
      startedAt: day(-2),
      messages: [message("new-1", day(-2))],
    });
    expect(await purgeExpiredContent(org.database, null)).toBe(0);
    await org.database.query("INSERT INTO org_policies (id, version, body) VALUES (1, 1, $1)", [
      JSON.stringify({
        ...defaultCompanyPolicies,
        privacy: { ...defaultCompanyPolicies.privacy, chatRetentionDays: 30 },
      }),
    ]);
    expect(await purgeExpiredContent(org.database, 30)).toBe(2);
    const page = CompanyChatPage.parse((await org.call("davi", "GET", "/admin/audit/chats")).json);
    const old = page.entries.find((entry) => entry.title === "Fix rounding in invoice totals");
    expect(old).toMatchObject({ content: "expired", messages: 2 });
    expect(page.entries.find((entry) => entry.title === "Recent")).toMatchObject({ content: "kept" });
    expect((await org.call("davi", "GET", `/admin/audit/chats/${old?.id ?? ""}`)).json).toEqual({ error: "expired" });
    const events = CompanyEventPage.parse(
      (await org.call("davi", "GET", "/admin/audit/events?category=settings")).json,
    );
    expect(events.events[0]).toMatchObject({
      action: "retention_purged",
      actor: { kind: "system" },
      detail: { messages: 2 },
    });
  });

  it("pages, searches and exports the log as a safe CSV, and logs the export", async () => {
    const { org, upload } = await setup();
    await upload("iara", invoiceChat);
    await upload("iara", {
      ...invoiceChat,
      chatId: "chat-formula",
      title: "=SUM(A1:A9)",
      startedAt: day(0),
      messages: [message("f1", day(0))],
    });
    const first = CompanyChatPage.parse((await org.call("davi", "GET", "/admin/audit/chats?limit=1")).json);
    expect(first.entries[0]?.title).toBe("=SUM(A1:A9)");
    const second = CompanyChatPage.parse(
      (await org.call("davi", "GET", `/admin/audit/chats?limit=1&cursor=${encodeURIComponent(first.nextCursor ?? "")}`))
        .json,
    );
    expect(second.entries[0]?.title).toBe("Fix rounding in invoice totals");
    expect(second.nextCursor).toBeNull();
    const found = CompanyChatPage.parse((await org.call("davi", "GET", "/admin/audit/chats?query=rounding")).json);
    expect(found.entries).toHaveLength(1);

    const csv = await org.signed("davi", "GET", "/admin/audit/chats.csv");
    expect(csv.headers.get("content-type")).toContain("text/csv");
    const lines = (await csv.text()).trim().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(",'=SUM(A1:A9),");
    const events = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?category=access")).json);
    expect(events.events[0]).toMatchObject({ action: "audit_exported" });
  });

  it("takes a chat upload up to 2 MB, while other routes stay at 1 MB", async () => {
    const { org, upload } = await setup();
    const long = "a".repeat(150_000);
    const messages = Array.from({ length: 9 }, (_, index) => message(`big-${index}`, day(0), { text: long }));
    expect((await upload("iara", { ...invoiceChat, messages })).status).toBe(200);
    expect((await org.call("davi", "POST", "/admin/groups", { name: long.repeat(8) })).status).toBe(413);
  });
});
