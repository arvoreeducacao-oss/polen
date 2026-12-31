import { createHash, createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  AgentApiKeys,
  AgentSlackChannels,
  CompanyAgent,
  CompanyEventPage,
  CreatedAgentApiKey,
  CreatedAgentWebhook,
} from "@polen/shared";
import { migrate } from "@polen/service";
import { openMemoryDatabase } from "@polen/service/testing";
import { hashAgentApiKey, sendWebhook, signWebhookBody, type WebhookTarget } from "./agent-places.ts";
import { migrateOrg, orgMigrationLockKey, orgMigrations } from "./migrations.ts";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

type Sent = { url: string; headers: Record<string, string>; body: string };

function recordingFetch(status = 200) {
  const sent: Sent[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    sent.push({
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: String(init?.body ?? ""),
    });
    return new Response("{}", { status });
  }) as typeof fetch;
  return { sent, fetchImpl };
}

async function setup(options: { fetch?: typeof fetch; lookup?: (host: string) => Promise<string[]> } = {}) {
  let clock = Date.parse("2026-11-30T12:00:00Z");
  const org = await openTestOrg({
    people: ["davi", "iara"],
    fixedAdmins: ["davi"],
    now: () => clock,
    upstream: {
      ...(options.fetch ? { fetch: options.fetch } : {}),
      ...(options.lookup ? { lookup: options.lookup } : {}),
    },
  });
  orgs.push(org);
  const create = async (slug: string) =>
    CompanyAgent.parse(
      (
        await org.call("davi", "POST", "/admin/agents", {
          slug,
          name: slug === "help-desk" ? "Help Desk" : "Sales Desk",
          instructions: "Answer briefly.",
          dailyCapMicros: 5_000_000,
        })
      ).json,
    );
  return { org, create, advance: (ms: number) => (clock += ms) };
}

async function events(org: TestOrg) {
  return CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?limit=100")).json).events;
}

async function apiCall(
  org: TestOrg,
  method: string,
  path: string,
  token: string | null,
  payload?: unknown,
  headers: Record<string, string> = {},
) {
  const response = await org.request(`/org/agents${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

describe("the places migration", () => {
  it("adds the channel, key, webhook and message tables on top of an existing database", async () => {
    const database = openMemoryDatabase();
    try {
      const later = new Set([
        "org_0030_agent_places",
        "org_0034_agent_whatsapp",
        "org_0035_agent_responses",
        "org_0036_agent_message_files",
        "org_0038_agent_output_files",
      ]);
      const before = orgMigrations.filter((migration) => !later.has(migration.id));
      await migrate(database, { lockKey: orgMigrationLockKey, table: "org_schema_migrations", migrations: before });
      await migrateOrg(database);
      const ids = (await database.query<{ id: string }>("SELECT id FROM org_schema_migrations")).rows.map((r) => r.id);
      expect(ids).toContain("org_0030_agent_places");
      for (const table of [
        "org_agent_slack_channels",
        "org_agent_api_keys",
        "org_agent_webhooks",
        "org_agent_direct_messages",
      ]) {
        expect((await database.query(`SELECT count(*) FROM ${table}`)).rows).toHaveLength(1);
      }
      await database.query(
        "INSERT INTO org_people (id, email, name, role, active) VALUES ('a1', 'a@x.example', 'A', 'member', true)",
      );
      await database.query(
        "INSERT INTO org_agents (id, slug, name, description, instructions, daily_cap_micros, created_by) VALUES ('a1', 'a', 'A', '', '', 1, 'a1')",
      );
      const link = "INSERT INTO org_agent_slack_channels (agent_id, channel_id, mode) VALUES ('a1', $1, $2)";
      await database.query(link, ["C0ONE", "all"]);
      await expect(database.query(link, ["C0ONE", "all"])).rejects.toThrow();
      await expect(database.query(link, ["C0TWO", "loud"])).rejects.toThrow();
      await database.query("DELETE FROM org_agents WHERE id = 'a1'");
      expect((await database.query("SELECT 1 FROM org_agent_slack_channels")).rows).toEqual([]);
    } finally {
      await database.close();
    }
  });
});

describe("Slack channels linked to an agent", () => {
  it("links, updates and unlinks a channel and keeps it to one agent", async () => {
    const { org, create } = await setup();
    const help = await create("help-desk");
    const sales = await create("sales-desk");
    const base = `/admin/agents/${help.id}/slack-channels`;

    const linked = await org.call("davi", "POST", base, { channelId: "C0HELP", mode: "all" });
    expect(linked.status).toBe(201);
    expect(linked.json).toEqual({ channelId: "C0HELP", name: null, mode: "all", enabled: true });
    expect((await org.call("iara", "POST", base, { channelId: "C0OPS" })).status).toBe(403);
    expect((await org.call("davi", "POST", base, { channelId: "not a channel" })).status).toBe(400);
    expect(
      (await org.call("davi", "POST", `/admin/agents/${sales.id}/slack-channels`, { channelId: "C0HELP" })).json,
    ).toEqual({ error: "channel_taken" });

    const changed = await org.call("davi", "PATCH", `${base}/C0HELP`, { mode: "mention", enabled: false });
    expect(changed.json).toMatchObject({ mode: "mention", enabled: false });
    expect((await org.call("davi", "PATCH", `${base}/C0HELP`, {})).status).toBe(400);
    expect((await org.call("davi", "PATCH", `${base}/C0NONE`, { enabled: true })).status).toBe(404);
    expect(AgentSlackChannels.parse((await org.call("davi", "GET", base)).json).channels).toHaveLength(1);

    const view = CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${help.id}`)).json);
    expect(view.places).toEqual({
      slackChannels: [{ channelId: "C0HELP", name: null, mode: "mention", enabled: false }],
      api: { keys: 0 },
      webhook: null,
      whatsapp: null,
    });

    expect((await org.signed("davi", "DELETE", `${base}/C0HELP`)).status).toBe(204);
    expect((await org.call("davi", "DELETE", `${base}/C0HELP`)).status).toBe(404);
    expect(AgentSlackChannels.parse((await org.call("davi", "GET", base)).json).channels).toEqual([]);

    const channelEvents = (await events(org)).filter((event) => event.action === "agent_channel_changed");
    expect(channelEvents.map((event) => event.detail.change)).toEqual(
      expect.arrayContaining(["linked", "updated", "unlinked"]),
    );
  });
});

describe("the inbound API keys", () => {
  it("shows the token once, stores only a hash, and works only for its own agent", async () => {
    const { org, create } = await setup();
    const help = await create("help-desk");
    await create("sales-desk");
    const created = await org.call("davi", "POST", `/admin/agents/${help.id}/api-keys`, { name: "Billing system" });
    expect(created.status).toBe(201);
    const key = CreatedAgentApiKey.parse(created.json);
    expect(key.token.startsWith("pak_")).toBe(true);
    expect(key.prefix).toBe(key.token.slice(0, 8));

    const stored = await org.database.query<{ hash: string; prefix: string }>(
      "SELECT hash, prefix FROM org_agent_api_keys",
    );
    expect(stored.rows).toEqual([{ hash: createHash("sha256").update(key.token).digest("hex"), prefix: key.prefix }]);
    expect(JSON.stringify(stored.rows)).not.toContain(key.token);
    expect(hashAgentApiKey(key.token)).toBe(stored.rows[0]?.hash);

    const listed = AgentApiKeys.parse((await org.call("davi", "GET", `/admin/agents/${help.id}/api-keys`)).json);
    expect(JSON.stringify(listed)).not.toContain(key.token);
    expect(JSON.stringify(listed)).not.toContain("hash");
    expect(listed.keys[0]).toMatchObject({ name: "Billing system", prefix: key.prefix, revokedAt: null });
    expect(CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${help.id}`)).json).places.api.keys).toBe(
      1,
    );
    expect((await org.call("iara", "POST", `/admin/agents/${help.id}/api-keys`, { name: "x" })).status).toBe(403);

    const accepted = await apiCall(org, "POST", "/help-desk/messages", key.token, {
      text: "Where is invoice 42?",
      threadKey: "ticket-9",
      metadata: { customer: "Contoso" },
    });
    expect(accepted.status).toBe(202);
    expect(accepted.json).toMatchObject({ status: "working" });
    const polled = await apiCall(org, "GET", `/help-desk/messages/${accepted.json.messageId as string}`, key.token);
    expect(polled).toEqual({ status: 200, json: { status: "working" } });

    const other = (path: string, token: string | null, payload: unknown) =>
      apiCall(org, "POST", path, token, payload).then((answer) => answer.status);
    expect(await other("/sales-desk/messages", key.token, { text: "hi" })).toBe(403);
    expect(await other("/no-such-agent/messages", key.token, { text: "hi" })).toBe(403);
    expect(await other("/help-desk/messages", null, { text: "hi" })).toBe(401);
    expect(await other("/help-desk/messages", `pak_${"a".repeat(43)}`, { text: "hi" })).toBe(401);
    expect(await other("/help-desk/messages", "mossp_abcdefghijklmnopqrstuv", { text: "hi" })).toBe(401);
    expect(await other("/help-desk/messages", key.token, { text: "" })).toBe(400);
    expect(await other("/help-desk/messages", key.token, { text: "x".repeat(8001) })).toBe(400);
    expect(await other("/help-desk/messages", key.token, { text: "hi", threadKey: "k".repeat(121) })).toBe(400);
    expect(await other("/help-desk/messages", key.token, { text: "hi", metadata: { a: 1 } })).toBe(400);
    expect(await other("/help-desk/messages", key.token, { text: "hi", extra: true })).toBe(400);
    expect((await apiCall(org, "GET", "/help-desk/messages/unknown-message", key.token)).status).toBe(404);

    const thread = await org.database.query<{ thread_key: string; external_thread_key: string | null }>(
      "SELECT thread_key, external_thread_key FROM org_agent_direct_messages",
    );
    expect(thread.rows[0]?.external_thread_key).toBe("ticket-9");
    expect(thread.rows[0]?.thread_key).toMatch(/^agent:[A-Za-z0-9_-]+:api:[A-Za-z0-9_-]+:[0-9a-f]{32}$/);
  });

  it("returns the same message for the same idempotency key within a day, and a new one after", async () => {
    const { org, create, advance } = await setup();
    const help = await create("help-desk");
    const first = CreatedAgentApiKey.parse(
      (await org.call("davi", "POST", `/admin/agents/${help.id}/api-keys`, { name: "Billing system" })).json,
    );
    const send = (text: string, key: string | undefined) =>
      apiCall(
        org,
        "POST",
        "/help-desk/messages",
        first.token,
        { text },
        key === undefined ? {} : { "idempotency-key": key },
      );

    const one = await send("Where is invoice 42?", "order-42");
    const again = await send("Where is invoice 42?", "order-42");
    expect(one.status).toBe(202);
    expect(again).toEqual({ status: 202, json: one.json });
    const other = await send("Where is invoice 43?", "order-43");
    expect(other.json.messageId).not.toBe(one.json.messageId);
    const plain = await send("No key", undefined);
    const plainAgain = await send("No key", undefined);
    expect(plain.json.messageId).not.toBe(plainAgain.json.messageId);
    expect(await send("hi", "")).toMatchObject({ status: 400 });
    expect(await send("hi", "k".repeat(201))).toMatchObject({ status: 400 });
    expect(
      (await org.database.query("SELECT id FROM org_agent_direct_messages WHERE idempotency_key = 'order-42'")).rows,
    ).toHaveLength(1);

    advance(24 * 60 * 60_000 + 1_000);
    const later = await send("Where is invoice 42?", "order-42");
    expect(later.status).toBe(202);
    expect(later.json.messageId).not.toBe(one.json.messageId);
  });

  it("stops a revoked key at once, refuses a paused agent or one over its cap, and limits the pace", async () => {
    const { org, create, advance } = await setup();
    const help = await create("help-desk");
    const key = CreatedAgentApiKey.parse(
      (await org.call("davi", "POST", `/admin/agents/${help.id}/api-keys`, { name: "Billing system" })).json,
    );
    expect((await apiCall(org, "POST", "/help-desk/messages", key.token, { text: "one" })).status).toBe(202);

    await org.call("davi", "PATCH", `/admin/agents/${help.id}`, { status: "paused" });
    expect((await apiCall(org, "POST", "/help-desk/messages", key.token, { text: "two" })).json).toEqual({
      error: "agent_paused",
    });
    await org.call("davi", "PATCH", `/admin/agents/${help.id}`, { status: "active", dailyCapMicros: 1 });
    await org.database.query(
      `INSERT INTO org_usage (month, day, person_id, connection_id, model, engine, cost_micros, priced, token_id)
       VALUES ('2026-11', '2026-11-30', $1, 'conn', 'claude-sonnet-5-5', 'chat', 5, true, 'tok')`,
      [help.id],
    );
    const capped = await apiCall(org, "POST", "/help-desk/messages", key.token, { text: "three" });
    expect(capped).toEqual({ status: 409, json: { error: "agent_over_cap" } });
    await org.call("davi", "PATCH", `/admin/agents/${help.id}`, { dailyCapMicros: 5_000_000 });

    let accepted = 1;
    let limited = 0;
    for (let index = 0; index < 40; index += 1) {
      const answer = await apiCall(org, "POST", "/help-desk/messages", key.token, { text: `burst ${index}` });
      if (answer.status === 202) accepted += 1;
      if (answer.status === 429) limited += 1;
    }
    expect(accepted).toBe(30);
    expect(limited).toBe(11);
    advance(61_000);
    expect((await apiCall(org, "POST", "/help-desk/messages", key.token, { text: "later" })).status).toBe(202);

    const revoked = await org.call("davi", "DELETE", `/admin/agents/${help.id}/api-keys/${key.id}`);
    expect(revoked.status).toBe(200);
    expect(revoked.json.revokedAt).toEqual(expect.any(String));
    expect((await apiCall(org, "POST", "/help-desk/messages", key.token, { text: "after" })).status).toBe(401);
    expect(CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${help.id}`)).json).places.api.keys).toBe(
      0,
    );

    const actions = (await events(org)).map((event) => event.action);
    expect(actions).toEqual(expect.arrayContaining(["agent_api_key_created", "agent_api_key_revoked"]));
  });
});

describe("the outbound webhook", () => {
  it("seals the secret, shows it once, and signs what it sends", async () => {
    const recorded = recordingFetch();
    const { org, create } = await setup({ fetch: recorded.fetchImpl });
    const help = await create("help-desk");
    const base = `/admin/agents/${help.id}/webhook`;
    expect(((await org.call("davi", "GET", base)).json as { webhook: unknown }).webhook).toBe(null);

    const put = await org.call("davi", "PUT", base, {
      url: "https://hooks.northwind.example.com/polen",
      events: ["answer.done", "answer.failed", "answer.done"],
      format: "polen",
    });
    expect(put.status).toBe(201);
    const created = CreatedAgentWebhook.parse(put.json);
    expect(created).toMatchObject({
      hasSecret: true,
      events: ["answer.done", "answer.failed"],
      format: "polen",
      lastStatus: null,
    });

    const stored = await org.database.query<{ secret_ciphertext: Uint8Array }>(
      "SELECT secret_ciphertext FROM org_agent_webhooks",
    );
    expect(Buffer.from(stored.rows[0]?.secret_ciphertext ?? []).includes(Buffer.from(created.secret))).toBe(false);
    const view = JSON.stringify((await org.call("davi", "GET", base)).json);
    expect(view).not.toContain(created.secret);
    expect(JSON.parse(view)).toMatchObject({ webhook: { hasSecret: true } });

    const test = await org.call("davi", "POST", `${base}/test`);
    expect(test.json).toEqual({ delivered: true, status: "200" });
    const delivery = recorded.sent[0];
    expect(delivery?.url).toBe("https://hooks.northwind.example.com/polen");
    const timestamp = delivery?.headers["x-polen-timestamp"] ?? "";
    expect(delivery?.headers["x-polen-signature"]).toBe(
      `sha256=${createHmac("sha256", created.secret)
        .update(`${timestamp}.${delivery?.body ?? ""}`)
        .digest("hex")}`,
    );
    expect(JSON.parse(delivery?.body ?? "{}")).toMatchObject({
      event: "answer.done",
      agent: { slug: "help-desk", name: "Help Desk" },
      source: "api",
      metadata: null,
    });
    const after = CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${help.id}`)).json);
    expect(after.places.webhook).toMatchObject({ url: "https://hooks.northwind.example.com/polen", lastStatus: "200" });

    const rotated = await org.call("davi", "PUT", base, {
      url: "https://hooks.northwind.example.com/polen",
      events: ["answer.done"],
    });
    expect(rotated.status).toBe(200);
    expect(CreatedAgentWebhook.parse(rotated.json).secret).not.toBe(created.secret);
    expect(CreatedAgentWebhook.parse(rotated.json).format).toBe("polen");

    expect((await org.signed("davi", "DELETE", base)).status).toBe(204);
    expect((await org.call("davi", "POST", `${base}/test`)).status).toBe(404);
    expect((await org.call("davi", "DELETE", base)).status).toBe(404);
    expect((await events(org)).filter((event) => event.action === "agent_webhook_changed")).toHaveLength(3);
  });

  it("makes a new webhook Standard Webhooks, tests it with a signed event and lets an admin switch the format", async () => {
    const recorded = recordingFetch();
    const { org, create } = await setup({ fetch: recorded.fetchImpl });
    const help = await create("help-desk");
    const base = `/admin/agents/${help.id}/webhook`;
    const created = CreatedAgentWebhook.parse(
      (await org.call("davi", "PUT", base, { url: "https://hooks.northwind.example.com/std", events: ["answer.done"] }))
        .json,
    );
    expect(created.format).toBe("standard");
    expect(created.secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
    expect(Buffer.from(created.secret.slice(6), "base64")).toHaveLength(32);

    expect((await org.call("davi", "POST", `${base}/test`)).json).toEqual({ delivered: true, status: "200" });
    const delivery = recorded.sent[0];
    const id = delivery?.headers["webhook-id"] ?? "";
    const timestamp = delivery?.headers["webhook-timestamp"] ?? "";
    expect(id).toMatch(/^wh_test_[A-Za-z0-9_-]+$/);
    expect(delivery?.headers["webhook-signature"]).toBe(
      `v1,${createHmac("sha256", Buffer.from(created.secret.slice(6), "base64"))
        .update(`${id}.${timestamp}.${delivery?.body ?? ""}`)
        .digest("base64")}`,
    );
    expect(delivery?.headers["x-polen-signature"]).toBeUndefined();
    expect(JSON.parse(delivery?.body ?? "{}")).toMatchObject({
      object: "event",
      type: "webhook.test",
      data: { model: "help-desk" },
    });

    const switched = CreatedAgentWebhook.parse(
      (
        await org.call("davi", "PUT", base, {
          url: "https://hooks.northwind.example.com/std",
          events: ["answer.done"],
          format: "polen",
        })
      ).json,
    );
    expect(switched.format).toBe("polen");
    const kept = CreatedAgentWebhook.parse(
      (await org.call("davi", "PUT", base, { url: "https://hooks.northwind.example.com/std", events: ["answer.done"] }))
        .json,
    );
    expect(kept.format).toBe("polen");
    expect(
      (
        await org.call("davi", "PUT", base, {
          url: "https://hooks.northwind.example.com/std",
          events: ["answer.done"],
          format: "other",
        })
      ).status,
    ).toBe(400);
    const changes = (await events(org)).filter((event) => event.action === "agent_webhook_changed");
    expect(changes.map((event) => event.detail.format)).toEqual(expect.arrayContaining(["standard", "polen"]));
  });

  it("refuses an address that is not https outside the cluster, is local, or resolves to a metadata address", async () => {
    const { org, create } = await setup({
      lookup: async (host) => (host === "evil.northwind.example.com" ? ["169.254.169.254"] : ["203.0.113.10"]),
    });
    const help = await create("help-desk");
    const base = `/admin/agents/${help.id}/webhook`;
    for (const url of [
      "http://hooks.northwind.example.com/polen",
      "https://localhost/polen",
      "https://127.0.0.1/polen",
      "https://169.254.169.254/latest",
      "https://evil.northwind.example.com/polen",
      "ftp://hooks.northwind.example.com",
      "not a url",
    ]) {
      expect((await org.call("davi", "PUT", base, { url, events: ["answer.done"] })).status).toBe(400);
    }
    expect(
      (await org.call("davi", "PUT", base, { url: "https://hooks.northwind.example.com/polen", events: [] })).status,
    ).toBe(400);
    expect((await org.database.query("SELECT 1 FROM org_agent_webhooks")).rows).toEqual([]);
    const inCluster = await org.call("davi", "PUT", base, {
      url: "http://desk.tools.svc.cluster.local:3000/webhooks/agents/help",
      events: ["answer.done"],
    });
    expect([200, 201]).toContain(inCluster.status);
  });

  it("tries three times with a pause between, never throws, and does not retry a refused address", async () => {
    const pauses: number[] = [];
    let calls = 0;
    const failing = (async () => {
      calls += 1;
      if (calls === 1) throw new Error("connection reset");
      return new Response("{}", { status: 502 });
    }) as typeof fetch;
    const target: WebhookTarget = {
      url: "https://hooks.northwind.example.com/polen",
      events: ["answer.done"],
      format: "polen",
      secret: "whsec_test",
    };
    const payload = {
      event: "answer.done" as const,
      agent: { slug: "help-desk", name: "Help Desk" },
      messageId: "m1",
      source: "slack" as const,
      threadKey: "C0HELP:1700000000.000100",
      metadata: null,
      answer: "Done.",
      at: "2026-11-30T12:00:00.000Z",
    };
    const sender = {
      fetch: failing,
      lookup: async () => ["203.0.113.10"],
      now: () => 1_700_000_000_000,
      sleep: async (ms: number) => void pauses.push(ms),
    };
    expect(await sendWebhook(sender, target, { id: "m1", payload })).toEqual({ delivered: false, status: "502" });
    expect(calls).toBe(3);
    expect(pauses).toHaveLength(2);

    calls = 0;
    const refused = await sendWebhook({ ...sender, lookup: async () => ["169.254.169.254"] }, target, {
      id: "m1",
      payload,
    });
    expect(refused).toEqual({ delivered: false, status: "refused" });
    expect(calls).toBe(0);
    expect(signWebhookBody("s", "1", "{}")).toBe(`sha256=${createHmac("sha256", "s").update("1.{}").digest("hex")}`);
  });
});
