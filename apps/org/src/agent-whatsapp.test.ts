import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  AgentWhatsappAnswer,
  CompanyAgent,
  CompanyEventPage,
  CreatedAgentWebhook,
  type AgentPrincipal,
  type AgentTurnStart,
  type SlackTurnStatus,
} from "@polen/shared";
import { migrate } from "@polen/service";
import { openMemoryDatabase } from "@polen/service/testing";
import { AgentDirectWorker } from "./agent-direct.ts";
import type { AgentTurns } from "./agent-turns.ts";
import { markdownToWhatsapp, splitWhatsappText, verifyWhatsappSignature } from "./agent-whatsapp.ts";
import { migrateOrg, orgMigrationLockKey, orgMigrations } from "./migrations.ts";
import type { GatewayTurnAnswer } from "./slack/gateway-turns.ts";
import { domain, openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];
const servers: Server[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
  for (const server of servers.splice(0)) await new Promise<void>((resolve) => server.close(() => resolve()));
});

const appSecret = "northwind-app-secret";
const accessToken = "EAAGnorthwindtokenvalue";
const phoneNumberId = "104200000000001";
const ada = "+5511999990001";
const bia = "+5511999990002";

function sign(body: string, secret = appSecret): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

function inbound(messages: unknown[], options: { phoneNumberId?: string; statuses?: unknown[] } = {}): string {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: {
                display_phone_number: "551133330000",
                phone_number_id: options.phoneNumberId ?? phoneNumberId,
              },
              ...(messages.length > 0 ? { messages } : {}),
              ...(options.statuses ? { statuses: options.statuses } : {}),
            },
          },
        ],
      },
    ],
  });
}

function text(from: string, id: string, body: string) {
  return { from: from.slice(1), id, timestamp: "1700000000", type: "text", text: { body } };
}

class FakeTurns implements AgentTurns {
  starts: { agent: AgentPrincipal; turn: AgentTurnStart }[] = [];
  answers: GatewayTurnAnswer[] = [];
  last: GatewayTurnAnswer | null = null;

  async start(agent: AgentPrincipal, turn: AgentTurnStart): Promise<GatewayTurnAnswer> {
    this.starts.push({ agent, turn });
    return { kind: "status", status: status({ requestId: turn.requestId, state: "running" }) };
  }

  async status(): Promise<GatewayTurnAnswer> {
    this.last = this.answers.shift() ?? this.last;
    return this.last ?? { kind: "status", status: status({ state: "running" }) };
  }

  async stop(): Promise<GatewayTurnAnswer> {
    return { kind: "status", status: status({ state: "running" }) };
  }

  async decide(): Promise<GatewayTurnAnswer> {
    return { kind: "status", status: status({ state: "running" }) };
  }

  answer(answer: string, overrides: Partial<SlackTurnStatus> = {}): void {
    this.answers.push({ kind: "status", status: status({ answer, ...overrides }) });
  }
}

function status(overrides: Partial<SlackTurnStatus> = {}): SlackTurnStatus {
  return {
    requestId: "direct_x",
    state: "done",
    answer: "",
    usedData: false,
    conversationPath: "/c/chat_helpdesk",
    errorCode: null,
    ...overrides,
  };
}

type GraphCall = { path: string; authorization: string | undefined; body: Record<string, unknown> };

async function fakeGraph() {
  const calls: GraphCall[] = [];
  const behaviour = { statuses: [] as number[] };
  const server = createServer((request, response) => {
    let raw = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => (raw += chunk));
    request.on("end", () => {
      const code = behaviour.statuses.shift() ?? 200;
      if (code === 200) {
        calls.push({
          path: request.url ?? "",
          authorization: request.headers.authorization,
          body: JSON.parse(raw) as Record<string, unknown>,
        });
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ messages: [{ id: "wamid.out" }] }));
        return;
      }
      response.writeHead(code, { "content-type": "application/json" });
      response.end(
        JSON.stringify({ error: { message: `Invalid token ${accessToken}`, type: "OAuthException", code: 190 } }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v21.0`;
  return {
    calls,
    behaviour,
    url,
    bodies: () => calls.map((call) => String(call.body.text && (call.body.text as { body: string }).body)),
  };
}

async function setup() {
  let clock = Date.parse("2026-11-30T12:00:00Z");
  const org = await openTestOrg({ people: ["davi", "iara"], fixedAdmins: ["davi"], now: () => clock });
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
  const agent = await create("help-desk");
  const other = await create("sales-desk");
  const put = (id: string, change: Record<string, unknown> = {}) =>
    org.call("davi", "PUT", `/admin/agents/${id}/whatsapp`, {
      phoneNumberId,
      displayPhone: "+55 11 3333-0000",
      accessToken,
      appSecret,
      allowedSenders: [ada],
      ...change,
    });
  const graph = await fakeGraph();
  const turns = new FakeTurns();
  const hooks: { body: string }[] = [];
  const worker = new AgentDirectWorker({
    sql: org.database,
    app: async () => null,
    turns,
    defaultLocale: "en",
    allowedDomains: [domain],
    secretKey: org.secretKey,
    webhooks: {
      fetch: (async (_input: string | URL | Request, init?: RequestInit) => {
        hooks.push({ body: String(init?.body ?? "") });
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
      lookup: async () => ["203.0.113.10"],
      now: () => clock,
      sleep: async () => undefined,
    },
    whatsapp: { graphBaseUrl: graph.url },
    now: () => clock,
    log: () => undefined,
  });
  const step = async (seconds = 5) => {
    await worker.runDue();
    await worker.deliveriesSettled();
    clock += seconds * 1000;
  };
  const post = (body: string, signature: string | null = sign(body)) =>
    org.request("/org/whatsapp/webhook", {
      method: "POST",
      headers: { "content-type": "application/json", ...(signature ? { "x-hub-signature-256": signature } : {}) },
      body,
    });
  const rows = async () =>
    (
      await org.database.query<{
        status: string;
        outcome: string | null;
        text: string;
        sender: string | null;
        thread_key: string;
        delivered_chunks: number;
        metadata: Record<string, string>;
      }>(
        "SELECT status, outcome, text, sender, thread_key, delivered_chunks, metadata FROM org_agent_direct_messages ORDER BY seq",
      )
    ).rows;
  return {
    org,
    agent,
    other,
    put,
    graph,
    turns,
    hooks,
    worker,
    step,
    post,
    rows,
    advance: (ms: number) => (clock += ms),
  };
}

describe("the WhatsApp migration", () => {
  it("adds the place table and lets direct messages come from WhatsApp", async () => {
    const database = openMemoryDatabase();
    try {
      const before = orgMigrations.filter((migration) => migration.id !== "org_0034_agent_whatsapp");
      await migrate(database, { lockKey: orgMigrationLockKey, table: "org_schema_migrations", migrations: before });
      await migrateOrg(database);
      const ids = (await database.query<{ id: string }>("SELECT id FROM org_schema_migrations")).rows.map((r) => r.id);
      expect(ids).toContain("org_0034_agent_whatsapp");
      await database.query(
        "INSERT INTO org_people (id, email, name, role, active) VALUES ('a1', 'a@x.example', 'A', 'member', true)",
      );
      await database.query(
        "INSERT INTO org_people (id, email, name, role, active) VALUES ('a2', 'b@x.example', 'B', 'member', true)",
      );
      await database.query(
        "INSERT INTO org_agents (id, slug, name, description, instructions, daily_cap_micros, created_by) VALUES ('a1', 'a', 'A', '', '', 1, 'a1'), ('a2', 'b', 'B', '', '', 1, 'a1')",
      );
      const place =
        "INSERT INTO org_agent_whatsapp (agent_id, phone_number_id, display_phone, access_token_ciphertext, access_token_nonce, app_secret_ciphertext, app_secret_nonce, verify_token) VALUES ($1, $2, '+1', '\\x00', '\\x00', '\\x00', '\\x00', $3)";
      await database.query(place, ["a1", "1001", "vt1"]);
      await expect(database.query(place, ["a2", "1001", "vt2"])).rejects.toThrow();
      await expect(database.query(place, ["a2", "1002", "vt1"])).rejects.toThrow();
      await database.query(
        "INSERT INTO org_agent_direct_messages (id, agent_id, source, thread_key, text, sender, external_message_id) VALUES ('m1', 'a1', 'whatsapp', 't', 'x', '+5511999990001', 'wamid.1')",
      );
      await expect(
        database.query(
          "INSERT INTO org_agent_direct_messages (id, agent_id, source, thread_key, text, external_message_id) VALUES ('m2', 'a1', 'whatsapp', 't', 'x', 'wamid.1')",
        ),
      ).rejects.toThrow();
      await expect(
        database.query(
          "INSERT INTO org_agent_direct_messages (id, agent_id, source, thread_key, text) VALUES ('m3', 'a1', 'fax', 't', 'x')",
        ),
      ).rejects.toThrow();
      await database.query("DELETE FROM org_agents WHERE id = 'a1'");
      expect((await database.query("SELECT 1 FROM org_agent_whatsapp")).rows).toEqual([]);
    } finally {
      await database.close();
    }
  });
});

describe("the admin routes of the WhatsApp place", () => {
  it("creates, shows no secret, keeps the verify token on change, and removes the place", async () => {
    const { org, agent, other, put } = await setup();
    expect((await put(agent.id, { accessToken: undefined })).status).toBe(400);
    expect((await put(agent.id, { appSecret: undefined })).status).toBe(400);
    expect((await org.call("iara", "PUT", `/admin/agents/${agent.id}/whatsapp`, {})).status).toBe(403);

    const created = await put(agent.id);
    expect(created.status).toBe(201);
    const shown = AgentWhatsappAnswer.parse(created.json).whatsapp;
    expect(shown).toMatchObject({
      phoneNumberId,
      displayPhone: "+55 11 3333-0000",
      hasAccessToken: true,
      hasAppSecret: true,
      allowedSenders: [ada],
      anyone: false,
      enabled: true,
      lastInboundAt: null,
      lastError: null,
      webhookUrl: "https://polen.northwind.example.com/gateway/whatsapp/webhook",
    });
    expect(shown?.verifyToken).toMatch(/^wvt_/);
    const serialized = JSON.stringify((await org.call("davi", "GET", `/admin/agents/${agent.id}/whatsapp`)).json);
    expect(serialized).not.toContain(accessToken);
    expect(serialized).not.toContain(appSecret);

    const stored = await org.database.query("SELECT access_token_ciphertext FROM org_agent_whatsapp");
    expect(Buffer.from(stored.rows[0]?.access_token_ciphertext as Uint8Array).toString("utf8")).not.toContain(
      accessToken,
    );

    expect((await put(other.id)).json).toEqual({ error: "channel_taken" });

    const changed = await put(agent.id, {
      accessToken: undefined,
      appSecret: undefined,
      allowedSenders: [ada, bia, ada],
      anyone: true,
      enabled: false,
    });
    expect(changed.status).toBe(200);
    const after = AgentWhatsappAnswer.parse(changed.json).whatsapp;
    expect(after).toMatchObject({ allowedSenders: [ada, bia], anyone: true, enabled: false, hasAccessToken: true });
    expect(after?.verifyToken).toBe(shown?.verifyToken);

    expect((await put(agent.id, { allowedSenders: ["5511999990001"] })).status).toBe(400);
    expect((await put(agent.id, { phoneNumberId: "not-a-number" })).status).toBe(400);

    const view = CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}`)).json);
    expect(view.places.whatsapp).toEqual({
      displayPhone: "+55 11 3333-0000",
      enabled: false,
      anyone: true,
      allowedSenders: 2,
      lastInboundAt: null,
      lastError: null,
    });
    expect(JSON.stringify(view)).not.toContain(accessToken);

    expect((await org.call("davi", "DELETE", `/admin/agents/${agent.id}/whatsapp`)).status).toBe(204);
    expect(
      AgentWhatsappAnswer.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}/whatsapp`)).json),
    ).toEqual({
      whatsapp: null,
    });
    expect((await org.call("davi", "DELETE", `/admin/agents/${agent.id}/whatsapp`)).status).toBe(404);

    const events = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?limit=100")).json).events;
    expect(events.filter((event) => event.action === "agent_whatsapp_changed")).toHaveLength(3);
    expect(JSON.stringify(events)).not.toContain(accessToken);
    expect(JSON.stringify(events)).not.toContain(appSecret);
    expect(CreatedAgentWebhook.safeParse({}).success).toBe(false);
  });
});

describe("the public webhook", () => {
  it("answers Meta's challenge only for a known verify token", async () => {
    const { org, agent, put } = await setup();
    const token = AgentWhatsappAnswer.parse((await put(agent.id)).json).whatsapp?.verifyToken ?? "";
    const verify = (query: string) => org.request(`/org/whatsapp/webhook?${query}`);

    const good = await verify(`hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=1158201444`);
    expect(good.status).toBe(200);
    expect(await good.text()).toBe("1158201444");
    expect(good.headers.get("content-type")).toContain("text/plain");
    expect((await verify(`hub.mode=subscribe&hub.verify_token=wvt_other&hub.challenge=1`)).status).toBe(403);
    expect((await verify(`hub.mode=subscribe&hub.challenge=1`)).status).toBe(403);
    expect((await verify(`hub.mode=unsubscribe&hub.verify_token=${token}&hub.challenge=1`)).status).toBe(403);
    expect((await verify(`hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=%3Cscript%3E`)).status).toBe(403);
  });

  it("accepts a message only with a valid signature from the app secret of that number", async () => {
    const { agent, put, post, rows } = await setup();
    await put(agent.id);
    const body = inbound([text(ada, "wamid.1", "Where is my invoice?")]);

    expect((await post(body, null)).status).toBe(401);
    expect((await post(body, sign(body, "another-secret"))).status).toBe(401);
    expect((await post(body, "sha256=zz")).status).toBe(401);
    expect((await post(body, sign(body).replace("sha256=", ""))).status).toBe(401);
    expect((await post(body, sign(`${body} `))).status).toBe(401);
    expect(await rows()).toEqual([]);

    expect((await post("not json")).status).toBe(401);
    expect((await post(inbound([text(ada, "wamid.2", "Hi")], { phoneNumberId: "999900001111" }))).status).toBe(401);
    expect(await rows()).toEqual([]);

    const accepted = await post(body);
    expect(accepted.status).toBe(200);
    expect(await rows()).toMatchObject([
      {
        status: "queued",
        text: "Where is my invoice?",
        sender: ada,
        thread_key: expect.stringMatching(/^agent:.+:wa:\+5511999990001$/),
      },
    ]);
  });

  it("filters senders, dedupes by message id, ignores statuses and rate limits one sender", async () => {
    const { org, agent, put, post, rows } = await setup();
    await put(agent.id);

    await post(inbound([text(bia, "wamid.b1", "I am not on the list")]));
    expect(await rows()).toEqual([]);

    const first = inbound([text(ada, "wamid.a1", "One")]);
    await post(first);
    await post(first);
    await post(inbound([], { statuses: [{ id: "wamid.out", status: "delivered", recipient_id: ada.slice(1) }] }));
    expect(await rows()).toHaveLength(1);

    for (let index = 0; index < 14; index += 1) await post(inbound([text(ada, `wamid.f${index}`, `Flood ${index}`)]));
    expect(await rows()).toHaveLength(10);

    await put(agent.id, { anyone: true, accessToken: undefined, appSecret: undefined });
    await post(inbound([text(bia, "wamid.b2", "Now anyone can write")]));
    expect((await rows()).filter((row) => row.sender === bia)).toHaveLength(1);

    await put(agent.id, { enabled: false, accessToken: undefined, appSecret: undefined });
    const before = (await rows()).length;
    await post(inbound([text(ada, "wamid.a9", "After it was switched off")]));
    expect(await rows()).toHaveLength(before);
    const view = CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}`)).json);
    expect(view.places.whatsapp?.lastInboundAt).toBe("2026-11-30T12:00:00.000Z");
  });

  it("keeps a non-text message for a short fixed reply", async () => {
    const { agent, put, post, rows } = await setup();
    await put(agent.id);
    await post(
      inbound([{ from: ada.slice(1), id: "wamid.i1", timestamp: "1700000000", type: "image", image: { id: "m1" } }]),
    );
    await post(inbound([{ from: ada.slice(1), id: "wamid.r1", timestamp: "1700000000", type: "reaction" }]));
    expect(await rows()).toMatchObject([{ metadata: { unsupported: "image" }, text: "" }]);
  });
});

describe("the worker answering on WhatsApp", () => {
  it("runs the turn as an outside person, replies through the Graph API and fires the webhook with source whatsapp", async () => {
    const { org, agent, put, post, turns, graph, worker, step, hooks, rows } = await setup();
    await put(agent.id);
    const webhook = await org.call("davi", "PUT", `/admin/agents/${agent.id}/webhook`, {
      url: "https://hooks.northwind.example.com/answers",
      format: "polen",
      events: ["answer.done"],
    });
    expect(webhook.status).toBe(201);

    await post(inbound([text(ada, "wamid.1", "What plan includes the report?")]));
    await step();
    expect(turns.starts).toHaveLength(1);
    const turn = turns.starts[0]?.turn;
    expect(turn?.threadKey).toBe(`agent:${agent.id}:wa:${ada}`);
    expect(turn?.text).toContain("outside person");
    expect(turn?.text).toContain("not a member of the company");
    expect(turn?.text).toContain("1");
    expect(turn?.text).toContain("What plan includes the report?");
    expect(turn?.text).toContain("ending in 0001");
    expect(turn?.text).not.toContain(ada);
    expect(turn?.text).not.toContain(ada.slice(1));

    turns.answer("The **Plus** plan includes it. See [the plans](https://northwind.example.com/plans).");
    await step();
    await step();
    expect(graph.calls).toHaveLength(1);
    expect(graph.calls[0]?.path).toBe(`/v21.0/${phoneNumberId}/messages`);
    expect(graph.calls[0]?.authorization).toBe(`Bearer ${accessToken}`);
    expect(graph.calls[0]?.body).toMatchObject({
      messaging_product: "whatsapp",
      to: ada.slice(1),
      type: "text",
      text: { body: "The *Plus* plan includes it. See the plans: https://northwind.example.com/plans." },
    });
    expect(await rows()).toMatchObject([{ status: "done", outcome: "answered" }]);
    const payload = JSON.parse(hooks[0]?.body ?? "{}") as { source?: string; event?: string; threadKey?: string };
    expect(payload).toMatchObject({ event: "answer.done", source: "whatsapp", threadKey: ada });

    await post(inbound([text(ada, "wamid.2", "And the price?")]));
    await step();
    expect(turns.starts[1]?.turn.thread).toEqual([
      { author: "Outside person", text: "What plan includes the report?" },
      { author: "Help Desk", text: expect.stringContaining("Plus") },
    ]);
    await worker.stop();
  });

  it("withholds an answer that used company data from a sender outside the list when anyone may write", async () => {
    const { org, agent, put, post, turns, graph, step, hooks, rows } = await setup();
    await org.call("davi", "PUT", `/admin/agents/${agent.id}/webhook`, {
      url: "https://hooks.northwind.example.com/answers",
      format: "polen",
      events: ["answer.done"],
    });
    await put(agent.id, { anyone: true });

    await post(inbound([text(bia, "wamid.s1", "What is the invoice total?")]));
    await step();
    turns.answer("The total is 4,200.", { usedData: true });
    await step();
    await step();
    expect(graph.bodies()).toEqual(["I can't share that here. Ask someone on the team."]);
    expect(await rows()).toMatchObject([{ status: "done", outcome: "data_withheld" }]);
    const stored = await org.database.query("SELECT error_code FROM org_agent_direct_messages");
    expect(stored.rows[0]).toEqual({ error_code: "data_withheld" });
    expect(JSON.parse(hooks.at(-1)?.body ?? "{}")).toMatchObject({
      event: "answer.done",
      answer: "The total is 4,200.",
    });

    await post(inbound([text(bia, "wamid.s2", "Say hello")]));
    await step();
    turns.answer("Hello there.", { usedData: false });
    await step();
    await step();
    expect(graph.bodies().at(-1)).toBe("Hello there.");

    await post(inbound([text(ada, "wamid.l1", "What is the invoice total?")]));
    await step();
    turns.answer("The total is 4,200.", { usedData: true });
    await step();
    await step();
    expect(graph.bodies().at(-1)).toBe("The total is 4,200.");
  });

  it("splits a long answer at 4096 characters and does not resend sent parts after a failure", async () => {
    const { agent, put, post, turns, graph, step, rows } = await setup();
    await put(agent.id);
    await post(inbound([text(ada, "wamid.1", "Write a lot")]));
    await step();
    const paragraph = `${"word ".repeat(300).trim()}`;
    turns.answer([paragraph, paragraph, paragraph, paragraph].join("\n\n"));
    graph.behaviour.statuses.push(200, 503);
    await step();
    await step(60);
    expect(graph.calls.length).toBeGreaterThanOrEqual(2);
    expect((await rows())[0]?.status).toBe("done");
    const bodies = graph.bodies();
    for (const body of bodies) expect(body.length).toBeLessThanOrEqual(4096);
    expect(bodies.join("\n\n")).toBe([paragraph, paragraph, paragraph, paragraph].join("\n\n"));
    expect((await rows())[0]?.delivered_chunks).toBe(bodies.length);
  });

  it("sends nothing and starts no turn for a paused agent, a sender removed from the list or a switched-off place", async () => {
    const { org, agent, put, post, turns, graph, step, rows } = await setup();
    await put(agent.id);
    await post(inbound([text(ada, "wamid.1", "Hello")]));
    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { status: "paused" });
    await step();
    expect(turns.starts).toHaveLength(0);
    expect(graph.calls).toHaveLength(0);
    expect(await rows()).toMatchObject([{ status: "failed", outcome: "agent_paused" }]);

    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { status: "active" });
    await post(inbound([text(ada, "wamid.2", "Hello again")]));
    await put(agent.id, { allowedSenders: [bia], accessToken: undefined, appSecret: undefined });
    await step();
    expect(turns.starts).toHaveLength(0);
    expect(graph.calls).toHaveLength(0);
    expect((await rows())[1]).toMatchObject({ status: "done", outcome: "sender_not_allowed" });
  });

  it("answers a non-text message with the fixed reply and no turn", async () => {
    const { agent, put, post, turns, graph, step } = await setup();
    await put(agent.id);
    await post(
      inbound([{ from: ada.slice(1), id: "wamid.i1", timestamp: "1700000000", type: "audio", audio: { id: "m1" } }]),
    );
    await step();
    expect(turns.starts).toHaveLength(0);
    expect(graph.bodies()).toEqual(["I can only read text messages here. Please write your question in words."]);
  });

  it("stores the Graph error without the token and stops retrying a refused token", async () => {
    const { org, agent, put, post, turns, graph, step, rows } = await setup();
    await put(agent.id);
    await post(inbound([text(ada, "wamid.1", "Hello")]));
    await step();
    turns.answer("Hi there");
    graph.behaviour.statuses.push(401);
    await step();
    await step();
    expect(await rows()).toMatchObject([{ status: "failed", outcome: "error_whatsapp_401" }]);
    const view = CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}`)).json);
    expect(view.places.whatsapp?.lastError).toContain("graph 401 190");
    expect(view.places.whatsapp?.lastError).not.toContain(accessToken);
    expect(view.places.whatsapp?.lastError).toContain("[redacted]");
  });
});

describe("formatting and signatures", () => {
  it("converts Markdown to WhatsApp formatting", () => {
    expect(markdownToWhatsapp("# Title\n**bold** and __also__ and *italic* and ~~gone~~")).toBe(
      "*Title*\n*bold* and *also* and _italic_ and ~gone~",
    );
    expect(markdownToWhatsapp("* one\n- two\n+ three")).toBe("- one\n- two\n- three");
    expect(
      markdownToWhatsapp("[docs](https://northwind.example.com/a) and [https://x.example](https://x.example)"),
    ).toBe("docs: https://northwind.example.com/a and https://x.example");
    expect(markdownToWhatsapp("[bad](javascript:alert(1))")).toBe("bad");
    expect(markdownToWhatsapp("Use `**x**` here\n```\n**raw**\n```")).toBe("Use `**x**` here\n```\n**raw**\n```");
    expect(markdownToWhatsapp("**[a](https://x.example/a)**")).toBe("*a: https://x.example/a*");
  });

  it("splits text on paragraph, line and space boundaries and hard-cuts a long word", () => {
    expect(splitWhatsappText("short")).toEqual(["short"]);
    expect(splitWhatsappText("aaaa\n\nbbbb\n\ncccc", 10)).toEqual(["aaaa\n\nbbbb", "cccc"]);
    expect(splitWhatsappText("aaaa bbbb cccc", 9)).toEqual(["aaaa bbbb", "cccc"]);
    expect(splitWhatsappText("x".repeat(25), 10)).toEqual(["x".repeat(10), "x".repeat(10), "x".repeat(5)]);
    for (const chunk of splitWhatsappText("lorem ipsum ".repeat(1000))) expect(chunk.length).toBeLessThanOrEqual(4096);
  });

  it("checks the signature in constant time over the raw bytes", () => {
    const body = Buffer.from('{"a":1}');
    expect(verifyWhatsappSignature("s3cret-value", body, sign(body.toString(), "s3cret-value"))).toBe(true);
    expect(verifyWhatsappSignature("s3cret-value", body, sign(body.toString(), "other"))).toBe(false);
    expect(verifyWhatsappSignature("s3cret-value", body, null)).toBe(false);
    expect(verifyWhatsappSignature("s3cret-value", body, `sha256=${"0".repeat(10)}`)).toBe(false);
    expect(verifyWhatsappSignature("s3cret-value", body, sign(body.toString(), "s3cret-value").toUpperCase())).toBe(
      false,
    );
  });
});
