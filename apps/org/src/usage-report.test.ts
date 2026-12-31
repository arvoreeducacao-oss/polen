import { afterEach, describe, expect, it } from "vitest";
import {
  CompanyConnection,
  CompanyEventPage,
  CompanyGroup,
  CompanyPeoplePage,
  CompanySpendLimits,
  CompanyUsage,
  MyCompany,
} from "@polen/shared";
import { monthAndDay } from "./month.ts";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

const thisMonth = monthAndDay(Date.now(), "UTC").month;

async function setup() {
  const org = await openTestOrg({
    people: ["iara", "caio", "davi"],
    fixedAdmins: ["davi"],
    upstream: {
      fetch: (async () =>
        new Response(
          JSON.stringify({ data: [{ id: "claude-sonnet-5-5", display_name: "Sonnet 5.5" }] }),
        )) as unknown as typeof fetch,
    },
  });
  orgs.push(org);
  const me = async (who: string) => MyCompany.parse((await org.call(who, "GET", "/me")).json);
  const iara = (await me("iara")).person.id;
  const caio = (await me("caio")).person.id;
  await me("davi");
  const eng = String((await org.call("davi", "POST", "/admin/groups", { name: "Engineering" })).json.id);
  await org.call("davi", "POST", `/admin/groups/${eng}/members`, { add: [iara], remove: [] });
  const connection = String(
    (
      await org.call("davi", "POST", "/admin/connections", {
        provider: "anthropic",
        key: "sk-northwind-example-0123456789",
        audience: { everyone: true },
      })
    ).json.id,
  );
  await org.call("davi", "PUT", "/admin/limits", {
    subject: { kind: "default" },
    perPersonMicros: 60_000_000,
    totalMicros: null,
  });
  await org.call("davi", "PUT", "/admin/limits", {
    subject: { kind: "group", id: eng },
    perPersonMicros: 300_000_000,
    totalMicros: 4_000_000_000,
  });
  const spend = (input: {
    person: string;
    group: string | null;
    day: string;
    cost: number;
    incognito?: string;
    month?: string;
  }) =>
    org.database.query(
      `INSERT INTO org_usage (month, day, person_id, billing_group_id, connection_id, model, engine, incognito_id,
         input_tokens, output_tokens, cost_micros, priced, token_id)
       VALUES ($1, $2, $3, $4, $5, 'claude-sonnet-5-5', 'chat', $6, 1000, 100, $7, true, 'token-1')`,
      [input.month ?? thisMonth, input.day, input.person, input.group, connection, input.incognito ?? null, input.cost],
    );
  await spend({ person: iara, group: eng, day: `${thisMonth}-03`, cost: 250_000_000 });
  await spend({ person: caio, group: null, day: `${thisMonth}-10`, cost: 50_000_000 });
  await spend({ person: caio, group: null, day: `${thisMonth}-10`, cost: 1_000_000, incognito: "incognito-1" });
  await spend({ person: caio, group: null, day: "2000-01-15", cost: 999_000_000, month: "2000-01" });
  return { org, me, iara, caio, eng, connection };
}

describe("the usage report", () => {
  it("adds up the month by day, group, person, model and incognito", async () => {
    const { org, iara, caio, eng } = await setup();
    expect((await org.call("iara", "GET", `/admin/usage?month=${thisMonth}`)).status).toBe(403);
    expect((await org.call("davi", "GET", "/admin/usage?month=2026-13")).status).toBe(400);
    const usage = CompanyUsage.parse((await org.call("davi", "GET", `/admin/usage?month=${thisMonth}`)).json);
    expect(usage).toMatchObject({
      month: thisMonth,
      spentMicros: 301_000_000,
      limitsMicros: 420_000_000,
      reach: { using: 2, total: 3 },
      nearLimit: 2,
      incognito: { chats: 1, people: 1, spentMicros: 1_000_000 },
    });
    expect(usage.topModel).toEqual({ label: "Sonnet 5.5", provider: "anthropic", share: 1 });
    expect(usage.days.find((day) => day.day === `${thisMonth}-03`)?.spentMicros).toBe(250_000_000);
    expect(usage.days[0]?.day).toBe(`${thisMonth}-01`);
    expect(usage.groups).toEqual([
      { id: eng, name: "Engineering", spentMicros: 250_000_000, limitMicros: 4_000_000_000 },
    ]);
    expect(usage.people).toEqual([
      { id: iara, name: "iara@northwind.example.com", spentMicros: 250_000_000, limitMicros: 300_000_000 },
      { id: caio, name: "caio@northwind.example.com", spentMicros: 51_000_000, limitMicros: 60_000_000 },
    ]);
    const old = CompanyUsage.parse((await org.call("davi", "GET", "/admin/usage?month=2000-01")).json);
    expect(old.spentMicros).toBe(999_000_000);
  });

  it("shows this month's spend on people, groups, connections, limits and each person's own view", async () => {
    const { org, me, iara, eng, connection } = await setup();
    const people = CompanyPeoplePage.parse((await org.call("davi", "GET", "/admin/people")).json);
    expect(people.people.find((person) => person.id === iara)).toMatchObject({
      monthSpendMicros: 250_000_000,
      limitShare: 250 / 300,
    });
    const groups = (await org.call("davi", "GET", "/admin/groups")).json as { groups: unknown[] };
    expect(groups.groups.map((group) => CompanyGroup.parse(group))).toEqual([
      { id: eng, name: "Engineering", members: 1, monthSpendMicros: 250_000_000 },
    ]);
    const connections = (await org.call("davi", "GET", "/admin/connections")).json as { connections: unknown[] };
    expect(CompanyConnection.parse(connections.connections[0])).toMatchObject({
      id: connection,
      monthSpendMicros: 301_000_000,
    });
    const limits = CompanySpendLimits.parse((await org.call("davi", "GET", "/admin/limits")).json);
    expect(limits.limits.map((limit) => [limit.subject.kind, limit.monthSpendMicros])).toEqual([
      ["default", 51_000_000],
      ["group", 250_000_000],
    ]);
    expect((await me("iara")).limit).toMatchObject({ spentMicros: 250_000_000, state: "warning" });
    expect((await me("davi")).limit).toMatchObject({ spentMicros: 0, state: "ok" });
  });

  it("exports the month as CSV, safe to open in a spreadsheet, and logs the export", async () => {
    const { org, caio } = await setup();
    await org.database.query("UPDATE org_people SET name = $2 WHERE id = $1", [
      caio,
      '=HYPERLINK("https://example.com")',
    ]);
    await org.database.query(
      `INSERT INTO org_usage (month, day, person_id, connection_id, model, engine, input_tokens, output_tokens,
         cost_micros, priced, token_id, estimated)
       SELECT month, day, person_id, connection_id, model, engine, 10, 20, 4000000, true, token_id, true
       FROM org_usage WHERE person_id = $1 AND month = $2 AND incognito_id IS NULL`,
      [caio, thisMonth],
    );
    expect((await org.signed("iara", "GET", `/admin/usage.csv?month=${thisMonth}`)).status).toBe(403);
    const response = await org.signed("davi", "GET", `/admin/usage.csv?month=${thisMonth}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    expect(response.headers.get("content-disposition")).toBe(`attachment; filename="polen-usage-${thisMonth}.csv"`);
    const lines = (await response.text()).trim().split("\n");
    expect(lines[0]).toBe(
      "day,person_email,person_name,group,connection,model,engine,incognito,requests,input_tokens,output_tokens,cost_usd,estimated_requests",
    );
    expect(lines).toHaveLength(4);
    expect(lines[1]).toBe(
      `${thisMonth}-03,iara@northwind.example.com,,Engineering,Anthropic,claude-sonnet-5-5,chat,no,1,1000,100,250.000000,0`,
    );
    expect(lines).toContain(
      `${thisMonth}-10,caio@northwind.example.com,"'=HYPERLINK(""https://example.com"")",,Anthropic,claude-sonnet-5-5,chat,yes,1,1000,100,1.000000,0`,
    );
    expect(lines).toContain(
      `${thisMonth}-10,caio@northwind.example.com,"'=HYPERLINK(""https://example.com"")",,Anthropic,claude-sonnet-5-5,chat,no,2,1010,120,54.000000,1`,
    );
    const events = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?category=access")).json);
    expect(events.events[0]).toMatchObject({ action: "usage_exported", object: { id: thisMonth } });
  });
});
