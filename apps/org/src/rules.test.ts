import { afterEach, describe, expect, it } from "vitest";
import { canUse, CompanyEventPage, CompanyModelRules, CompanySpendLimits, MyCompany } from "@polen/shared";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const key = "sk-northwind-example-0123456789";
const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

function provider(models: { id: string; display_name?: string }[]) {
  return (async () => new Response(JSON.stringify({ data: models }))) as unknown as typeof fetch;
}

async function setup() {
  const org = await openTestOrg({
    people: ["iara", "caio", "davi"],
    fixedAdmins: ["davi"],
    upstream: {
      fetch: provider([
        { id: "claude-opus-5-5", display_name: "Opus 5.5" },
        { id: "claude-sonnet-5-5", display_name: "Sonnet 5.5" },
      ]),
    },
  });
  orgs.push(org);
  const me = async (who: string) => MyCompany.parse((await org.call(who, "GET", "/me")).json);
  const iara = (await me("iara")).person.id;
  const caio = (await me("caio")).person.id;
  const eng = String((await org.call("davi", "POST", "/admin/groups", { name: "Engineering" })).json.id);
  const sales = String((await org.call("davi", "POST", "/admin/groups", { name: "Sales" })).json.id);
  await org.call("davi", "POST", `/admin/groups/${eng}/members`, { add: [iara], remove: [] });
  await org.call("davi", "POST", `/admin/groups/${sales}/members`, { add: [iara, caio], remove: [] });
  const connection = String(
    (await org.call("davi", "POST", "/admin/connections", { provider: "anthropic", key, audience: { everyone: true } }))
      .json.id,
  );
  return { org, me, iara, caio, eng, sales, connection };
}

describe("who may use which model", () => {
  it("starts every model with its connection's audience and the coding agents off", async () => {
    const { org, connection, me } = await setup();
    const rules = CompanyModelRules.parse((await org.call("davi", "GET", "/admin/models")).json);
    expect(rules.rows.map((row) => [row.key, row.costly, row.audience])).toEqual([
      [`model:${connection}:claude-opus-5-5`, true, { everyone: true }],
      [`model:${connection}:claude-sonnet-5-5`, false, { everyone: true }],
      ["engine:claude_code", false, { everyone: false, groupIds: [] }],
    ]);
    expect(rules.groups.map((group) => group.name)).toEqual(["Engineering", "Sales"]);
    const iara = await me("iara");
    expect(iara.connections).toEqual([
      {
        id: connection,
        provider: "anthropic",
        label: "Anthropic",
        models: [
          { id: "claude-opus-5-5", label: "Opus 5.5", costly: true },
          { id: "claude-sonnet-5-5", label: "Sonnet 5.5", costly: false },
        ],
        engines: ["chat"],
      },
    ]);
  });

  it("gives a model or Claude Code to a group, and each person sees only what their groups get", async () => {
    const { org, connection, eng, me } = await setup();
    const opus = encodeURIComponent(`model:${connection}:claude-opus-5-5`);
    expect(
      (await org.call("iara", "PUT", `/admin/models/${opus}`, { audience: { everyone: false, groupIds: [eng] } }))
        .status,
    ).toBe(403);
    expect(
      (await org.call("davi", "PUT", `/admin/models/${opus}`, { audience: { everyone: false, groupIds: [eng] } })).json,
    ).toMatchObject({ key: `model:${connection}:claude-opus-5-5`, audience: { everyone: false, groupIds: [eng] } });
    await org.call("davi", "PUT", `/admin/models/${encodeURIComponent("engine:claude_code")}`, {
      audience: { everyone: false, groupIds: [eng] },
    });
    expect((await me("iara")).connections[0]).toMatchObject({
      models: [{ id: "claude-opus-5-5" }, { id: "claude-sonnet-5-5" }],
      engines: ["chat", "claude_code"],
    });
    expect((await me("caio")).connections[0]).toMatchObject({
      models: [{ id: "claude-sonnet-5-5" }],
      engines: ["chat"],
    });

    expect(
      (
        await org.call("davi", "PUT", `/admin/models/${encodeURIComponent("model:nope:nothing")}`, {
          audience: { everyone: true },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await org.call("davi", "PUT", `/admin/models/${opus}`, {
          audience: { everyone: false, groupIds: ["no-such-group-1"] },
        })
      ).status,
    ).toBe(400);
    const events = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?limit=2")).json);
    expect(events.events.map((event) => [event.action, event.detail])).toEqual([
      ["models_changed", { from: "nobody", to: "1 groups", price: "none" }],
      ["models_changed", { from: "everyone", to: "1 groups", price: "4000000/20000000" }],
    ]);
  });

  it("hides a connection from people outside its audience", async () => {
    const { org, connection, eng, me } = await setup();
    await org.call("davi", "PATCH", `/admin/connections/${connection}`, {
      audience: { everyone: false, groupIds: [eng] },
    });
    expect((await me("caio")).connections).toEqual([]);
    expect((await me("iara")).connections).toHaveLength(1);
  });
});

describe("spending limits", () => {
  it("applies the person's own limit, else the highest of their groups, else the default", async () => {
    const { org, iara, eng, sales, me } = await setup();
    expect(CompanySpendLimits.parse((await org.call("davi", "GET", "/admin/limits")).json)).toEqual({
      warnAtPercent: 80,
      limits: [
        { subject: { kind: "default" }, name: null, perPersonMicros: null, totalMicros: null, monthSpendMicros: 0 },
      ],
    });
    expect((await me("caio")).limit).toMatchObject({ limitMicros: null, source: "default", state: "ok" });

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
    await org.call("davi", "PUT", "/admin/limits", {
      subject: { kind: "group", id: sales },
      perPersonMicros: 150_000_000,
      totalMicros: null,
    });
    expect((await me("iara")).limit).toMatchObject({ limitMicros: 300_000_000, source: "group", groupId: eng });
    expect((await me("caio")).limit).toMatchObject({ limitMicros: 150_000_000, source: "group", groupId: sales });

    await org.call("davi", "PUT", "/admin/limits", {
      subject: { kind: "person", id: iara },
      perPersonMicros: 10_000_000,
      totalMicros: null,
    });
    expect((await me("iara")).limit).toMatchObject({ limitMicros: 10_000_000, source: "person", groupId: null });
    const listed = CompanySpendLimits.parse((await org.call("davi", "GET", "/admin/limits")).json);
    expect(
      listed.limits.map((limit) => [limit.subject.kind, limit.name, limit.perPersonMicros, limit.totalMicros]),
    ).toEqual([
      ["default", null, 60_000_000, null],
      ["group", "Engineering", 300_000_000, 4_000_000_000],
      ["group", "Sales", 150_000_000, null],
      ["person", "iara@northwind.example.com", 10_000_000, null],
    ]);

    expect((await org.call("davi", "DELETE", `/admin/limits/people/${iara}`)).status).toBe(204);
    expect((await org.call("davi", "DELETE", `/admin/limits/people/${iara}`)).status).toBe(404);
    expect((await me("iara")).limit).toMatchObject({ limitMicros: 300_000_000, source: "group" });
    expect((await org.call("caio", "GET", "/admin/limits")).status).toBe(403);
  });

  it("refuses a total for anything but a group, and subjects that do not exist", async () => {
    const { org, iara } = await setup();
    expect(
      (
        await org.call("davi", "PUT", "/admin/limits", {
          subject: { kind: "person", id: iara },
          perPersonMicros: 1,
          totalMicros: 5,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await org.call("davi", "PUT", "/admin/limits", {
          subject: { kind: "person", id: iara },
          perPersonMicros: null,
          totalMicros: null,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await org.call("davi", "PUT", "/admin/limits", {
          subject: { kind: "group", id: "no-such-group-1" },
          perPersonMicros: 1,
          totalMicros: null,
        })
      ).status,
    ).toBe(404);
  });

  it("blocks at once when the limit is zero", async () => {
    const { org, me } = await setup();
    await org.call("davi", "PUT", "/admin/limits", {
      subject: { kind: "default" },
      perPersonMicros: 0,
      totalMicros: null,
    });
    expect((await me("caio")).limit).toMatchObject({ limitMicros: 0, state: "blocked" });
  });
});

describe("model prices", () => {
  async function priced() {
    const org = await openTestOrg({
      people: ["iara", "davi"],
      fixedAdmins: ["davi"],
      upstream: {
        fetch: provider([{ id: "claude-sonnet-5-5", display_name: "Sonnet 5.5" }, { id: "northwind-large" }]),
      },
    });
    orgs.push(org);
    await org.call("iara", "GET", "/me");
    const connection = String(
      (
        await org.call("davi", "POST", "/admin/connections", {
          provider: "anthropic",
          key,
          audience: { everyone: true },
        })
      ).json.id,
    );
    const rows = async () => CompanyModelRules.parse((await org.call("davi", "GET", "/admin/models")).json).rows;
    const put = (modelId: string, change: unknown) =>
      org.call("davi", "PUT", `/admin/models/${encodeURIComponent(`model:${connection}:${modelId}`)}`, change);
    return { org, connection, rows, put };
  }

  it("fills the price from Pólen's table, and keeps a model without one away from everybody", async () => {
    const { rows, org } = await priced();
    const [sonnet, large] = await rows();
    expect(sonnet).toMatchObject({
      price: { inputMicrosPerMillion: 2000000, outputMicrosPerMillion: 10000000 },
      knownPrice: { inputMicrosPerMillion: 2000000, outputMicrosPerMillion: 10000000 },
      audience: { everyone: true },
    });
    expect(large).toMatchObject({ price: null, knownPrice: null, audience: { everyone: false, groupIds: [] } });
    const me = MyCompany.parse((await org.call("iara", "GET", "/me")).json);
    expect(me.connections[0]?.models.map((model) => model.id)).toEqual(["claude-sonnet-5-5"]);
  });

  it("takes a gateway's own price, keeps those models closed until someone opens them, and refreshes the list", async () => {
    const listed = [
      {
        id: "anthropic/claude-haiku-5.5",
        name: "Claude Haiku 5.5",
        owned_by: "anthropic",
        type: "language",
        pricing: {
          input: "0.0000001",
          output: "0.0000005",
          input_tiers: [{ cost: "0.0000001" }, { cost: "0.0000005" }],
        },
      },
      { id: "alibaba/qwen3-embedding-4b", owned_by: "alibaba", type: "embedding" },
    ];
    const org = await openTestOrg({ people: ["davi"], fixedAdmins: ["davi"], upstream: { fetch: provider(listed) } });
    orgs.push(org);
    await org.call("davi", "GET", "/me");
    const connection = String(
      (await org.call("davi", "POST", "/admin/connections", { provider: "vercel", key, audience: { everyone: true } }))
        .json.id,
    );
    const rows = async () => CompanyModelRules.parse((await org.call("davi", "GET", "/admin/models")).json).rows;
    const [haiku, embedding] = await rows();
    expect(haiku).toMatchObject({
      price: { inputMicrosPerMillion: 100000, outputMicrosPerMillion: 500000 },
      knownPrice: { inputMicrosPerMillion: 100000, outputMicrosPerMillion: 500000 },
      audience: { everyone: false, groupIds: [] },
      modelKind: "chat",
      owner: "anthropic",
      tiered: true,
    });
    expect(embedding).toMatchObject({ modelKind: "embedding", owner: "alibaba", price: null });
    expect((await org.call("davi", "POST", `/admin/connections/${connection}/models`)).status).toBe(200);
    const listedAgain = await rows();
    expect(listedAgain.filter((row) => row.mediaPrice).every((row) => canUse(row.audience, []))).toBe(true);
    expect(listedAgain.filter((row) => !row.mediaPrice).map((row) => row.modelId)).toEqual([
      "anthropic/claude-haiku-5.5",
      "alibaba/qwen3-embedding-4b",
    ]);
  });

  it("prices a direct OpenAI model from Pólen's list, and keeps it closed until someone opens it", async () => {
    const org = await openTestOrg({
      people: ["davi"],
      fixedAdmins: ["davi"],
      upstream: { fetch: provider([{ id: "gpt-5.5" }, { id: "gpt-4o-2024-08-06" }, { id: "northwind-large" }]) },
    });
    orgs.push(org);
    await org.call("davi", "GET", "/me");
    await org.call("davi", "POST", "/admin/connections", { provider: "openai", key, audience: { everyone: true } });
    const rows = CompanyModelRules.parse((await org.call("davi", "GET", "/admin/models")).json).rows.filter(
      (row) => row.kind === "model",
    );
    expect(
      rows.map((row) => [
        row.modelId,
        row.knownPrice?.outputMicrosPerMillion ?? null,
        row.audience.everyone,
        row.tiered,
      ]),
    ).toEqual([
      ["gpt-5.5", 30000000, false, true],
      ["gpt-4o-2024-08-06", 10000000, false, false],
      ["northwind-large", null, false, false],
    ]);
  });

  it("asks for a price before a model goes to anyone, and takes both in one change", async () => {
    const { put, rows } = await priced();
    expect(await put("northwind-large", { audience: { everyone: true } })).toEqual({
      status: 400,
      json: { error: "price_required" },
    });
    const given = await put("northwind-large", {
      audience: { everyone: true },
      price: { inputMicrosPerMillion: 3000000, outputMicrosPerMillion: 15000000 },
    });
    expect(given.json).toMatchObject({
      price: { inputMicrosPerMillion: 3000000, outputMicrosPerMillion: 15000000 },
      audience: { everyone: true },
    });
    expect(await put("northwind-large", { price: null })).toEqual({ status: 400, json: { error: "price_required" } });
    expect(
      (await put("northwind-large", { price: null, audience: { everyone: false, groupIds: [] } })).json,
    ).toMatchObject({ price: null, audience: { everyone: false, groupIds: [] } });
    expect((await rows())[1]).toMatchObject({ price: null });
  });

  it("lets the company's price win over the table, and clearing it goes back to the table", async () => {
    const { put, org } = await priced();
    expect(
      (await put("claude-sonnet-5-5", { price: { inputMicrosPerMillion: 1500000, outputMicrosPerMillion: 7500000 } }))
        .json,
    ).toMatchObject({
      price: { inputMicrosPerMillion: 1500000, outputMicrosPerMillion: 7500000 },
      knownPrice: { inputMicrosPerMillion: 2000000, outputMicrosPerMillion: 10000000 },
    });
    expect(
      (await put("claude-sonnet-5-5", { price: { inputMicrosPerMillion: 1.5, outputMicrosPerMillion: 7 } })).status,
    ).toBe(400);
    expect((await put("claude-sonnet-5-5", { price: null })).json).toMatchObject({
      price: { inputMicrosPerMillion: 2000000, outputMicrosPerMillion: 10000000 },
      knownPrice: { inputMicrosPerMillion: 2000000, outputMicrosPerMillion: 10000000 },
    });
    expect(
      (await put("claude-sonnet-5-5", { price: { inputMicrosPerMillion: -1000000, outputMicrosPerMillion: 1000000 } }))
        .status,
    ).toBe(400);
    expect((await put("claude-sonnet-5-5", {})).status).toBe(400);
    expect(
      (
        await org.call("davi", "PUT", `/admin/models/${encodeURIComponent("engine:claude_code")}`, {
          price: { inputMicrosPerMillion: 1000000, outputMicrosPerMillion: 1000000 },
        })
      ).status,
    ).toBe(400);
  });
});
