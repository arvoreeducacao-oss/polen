import { afterEach, describe, expect, it } from "vitest";
import {
  CompanyAgent,
  CreatedAgentApiKey,
  CreatedAgentWebhook,
  type AgentComputerSpec,
  type AgentPrincipal,
  type AgentTurnStart,
  type SlackTurnStatus,
} from "@polen/shared";
import { createHash } from "node:crypto";
import { AgentDirectWorker, enqueueSlackDirect } from "./agent-direct.ts";
import { listAgentTurns } from "./agent-turn-records.ts";
import { chatTraceId } from "./llm-traces.ts";
import type { AgentTurns } from "./agent-turns.ts";
import { directMessageFrom } from "./slack/events.ts";
import type { GatewayTurnAnswer } from "./slack/gateway-turns.ts";
import { SlackListenerLease } from "./slack/lease.ts";
import { SlackListener } from "./slack/listener.ts";
import type { SocketHandlers, SocketOpener } from "./slack/socket-mode.ts";
import { domain, openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];
const listeners: SlackListener[] = [];

afterEach(async () => {
  for (const listener of listeners.splice(0)) await listener.stop();
  for (const org of orgs.splice(0)) await org.close();
});

const app = { botToken: "xoxb-northwind", teamId: "T0NORTH", botUserId: "U0BOT" };
const rootTs = "1700000000.000100";

const slackPeople: Record<
  string,
  { team_id: string; email: string | null; name: string; flags?: Record<string, boolean> }
> = {
  U0ADA: { team_id: "T0NORTH", email: `ada@${domain}`, name: "Ada" },
  U0GUEST: { team_id: "T0NORTH", email: `bia@${domain}`, name: "Bia", flags: { is_restricted: true } },
  U0TAIL: { team_id: "T0NORTH", email: `gus@${domain}.attacker.example`, name: "Gus" },
  U0OUT: { team_id: "T0OTHER", email: "otto@partner.example.com", name: "Otto" },
  U0ROBOT: { team_id: "T0NORTH", email: `robot@${domain}`, name: "Robot", flags: { is_bot: true } },
};

function fakeSlack() {
  const calls: { method: string; params: URLSearchParams }[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const method = new URL(String(input)).pathname.replace("/api/", "");
    const params = new URLSearchParams(String(init?.body ?? ""));
    calls.push({ method, params });
    if (method === "users.info") {
      const user = slackPeople[params.get("user") ?? ""];
      if (!user) return Response.json({ ok: false, error: "user_not_found" });
      return Response.json({
        ok: true,
        user: {
          id: params.get("user"),
          team_id: user.team_id,
          ...user.flags,
          profile: { ...(user.email ? { email: user.email } : {}), display_name: user.name },
        },
      });
    }
    if (method === "conversations.replies") return Response.json({ ok: true, messages: [] });
    if (method === "chat.postMessage") return Response.json({ ok: true, ts: "1700000999.000100" });
    if (method === "conversations.open") return Response.json({ ok: true, channel: { id: `D${params.get("users")}` } });
    if (method === "chat.getPermalink") {
      return Response.json({ ok: true, permalink: "https://northwind.slack.com/archives/C0DIRECT/p1700000000000100" });
    }
    return Response.json({ ok: true });
  };
  const posts = () =>
    calls
      .filter((call) => call.method === "chat.postMessage")
      .map((call) => ({
        channel: call.params.get("channel"),
        thread: call.params.get("thread_ts"),
        username: call.params.get("username"),
        text: call.params.get("text"),
      }));
  return { calls, fetch: fetchFn, posts };
}

class FakeTurns implements AgentTurns {
  starts: { agent: AgentPrincipal; turn: AgentTurnStart; computer?: AgentComputerSpec }[] = [];
  answers: GatewayTurnAnswer[] = [];
  startError: Error | null = null;

  async start(agent: AgentPrincipal, turn: AgentTurnStart, computer?: AgentComputerSpec): Promise<GatewayTurnAnswer> {
    if (this.startError) throw this.startError;
    this.starts.push({ agent, turn, ...(computer ? { computer } : {}) });
    return { kind: "status", status: status({ requestId: turn.requestId, state: "running" }) };
  }

  async status(): Promise<GatewayTurnAnswer> {
    return this.answers.shift() ?? { kind: "status", status: status({ state: "running" }) };
  }

  async stop(): Promise<GatewayTurnAnswer> {
    return { kind: "status", status: status({ state: "running" }) };
  }

  answer(text: string, overrides: Partial<SlackTurnStatus> = {}): void {
    this.answers.push({ kind: "status", status: status({ answer: text, ...overrides }) });
  }

  fail(errorCode: string): void {
    this.answers.push({ kind: "status", status: status({ state: "failed", answer: null, errorCode }) });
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

function message(overrides: Record<string, unknown> = {}, eventId = "Ev0001") {
  return {
    team_id: "T0NORTH",
    event_id: eventId,
    event: {
      type: "message",
      channel_type: "channel",
      user: "U0ADA",
      text: "Which plan includes the reading report?",
      ts: rootTs,
      channel: "C0DIRECT",
      ...overrides,
    },
  };
}

async function setup() {
  let clock = Date.parse("2026-11-30T12:00:00Z");
  const org = await openTestOrg({
    people: ["davi", "ada"],
    fixedAdmins: ["davi"],
    now: () => clock,
    computerChoices: { images: ["requests"], networkProfiles: ["reports-db"], defaultDiskGi: 20, maxDiskGi: 200 },
  });
  orgs.push(org);
  const create = async (slug: string, name: string) =>
    CompanyAgent.parse(
      (
        await org.call("davi", "POST", "/admin/agents", {
          slug,
          name,
          instructions: "Answer briefly.",
          dailyCapMicros: 5_000_000,
        })
      ).json,
    );
  const agent = await create("help-desk", "Help Desk");
  await org.call("davi", "POST", `/admin/agents/${agent.id}/slack-channels`, { channelId: "C0DIRECT", mode: "all" });
  await org.call("davi", "POST", `/admin/agents/${agent.id}/slack-channels`, {
    channelId: "C0MENTION",
    mode: "mention",
  });
  const slack = fakeSlack();
  const turns = new FakeTurns();
  const hooks: { url: string; headers: Record<string, string>; body: string }[] = [];
  const hookFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    hooks.push({
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: String(init?.body ?? ""),
    });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  const worker = new AgentDirectWorker({
    sql: org.database,
    app: async () => app,
    turns,
    defaultLocale: "en",
    allowedDomains: [domain],
    secretKey: org.secretKey,
    webhooks: {
      fetch: hookFetch,
      lookup: async () => ["203.0.113.10"],
      now: () => clock,
      sleep: async () => undefined,
    },
    fetch: slack.fetch,
    now: () => clock,
    log: () => undefined,
  });
  const step = async (seconds = 5) => {
    await worker.runDue();
    await worker.deliveriesSettled();
    clock += seconds * 1000;
  };
  return { org, agent, slack, turns, worker, step, hooks, at: () => new Date(clock) };
}

async function rows(org: TestOrg) {
  return (
    await org.database.query<{
      source: string;
      status: string;
      outcome: string | null;
      text: string;
      message_ts: string | null;
      error_code: string | null;
    }>("SELECT source, status, outcome, text, message_ts, error_code FROM org_agent_direct_messages ORDER BY seq")
  ).rows;
}

async function openListener(org: TestOrg, onDirect: () => void) {
  const sockets: SocketHandlers[] = [];
  const open: SocketOpener = (_url, handlers) => {
    sockets.push(handlers);
    return { send: () => undefined, close: () => undefined };
  };
  const listener = new SlackListener({
    sql: org.database,
    lease: new SlackListenerLease(org.database, "replica-a"),
    app: async () => ({ appToken: "xapp-1-northwind", teamId: app.teamId, botUserId: app.botUserId }),
    onDirectMessage: onDirect,
    open,
    fetch: async () => Response.json({ ok: true, url: "wss://wss-primary.slack.com/link/?ticket=northwind" }),
    schedule: () => () => undefined,
    log: () => undefined,
  });
  listeners.push(listener);
  await listener.tick();
  for (let attempt = 0; attempt < 100 && sockets.length === 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const socket = sockets[0];
  if (!socket) throw new Error("no socket");
  let envelope = 0;
  return async (payload: unknown) => {
    envelope += 1;
    await socket.onMessage(JSON.stringify({ type: "events_api", envelope_id: `env-${envelope}`, payload }));
    await new Promise((resolve) => setTimeout(resolve, 60));
  };
}

describe("Slack events for a channel linked to an agent", () => {
  it("routes the channel to its agent, honours the mode, and leaves other channels alone", async () => {
    const { org, agent } = await setup();
    let kicks = 0;
    const receive = await openListener(org, () => {
      kicks += 1;
    });

    await receive(message({}, "Ev0001"));
    await receive(
      message({ ts: "1700000001.000100", thread_ts: "1700000050.000100", text: "A reply elsewhere" }, "Ev0002"),
    );
    await receive(message({ ts: "1700000002.000100", thread_ts: rootTs, text: "A reply in my thread" }, "Ev0003"));
    await receive(message({ ts: "1700000003.000100", text: "ignored bot", bot_id: "B0X" }, "Ev0004"));
    await receive(message({ channel: "C0MENTION", ts: "1700000004.000100", text: "No mention here" }, "Ev0005"));
    await receive(
      message({ channel: "C0MENTION", ts: "1700000005.000100", text: "<@U0BOT> are you there?" }, "Ev0006"),
    );
    await receive(
      message(
        { type: "app_mention", channel: "C0MENTION", ts: "1700000005.000100", text: "<@U0BOT> are you there?" },
        "Ev0007",
      ),
    );
    await receive(
      message(
        { channel: "C0QUIET", ts: "1700000006.000100", text: "A message in a channel without an agent" },
        "Ev0008",
      ),
    );
    await receive(
      message({ type: "app_mention", channel: "C0OTHER", ts: "1700000007.000100", text: "<@U0BOT> hi" }, "Ev0009"),
    );

    expect((await rows(org)).map((row) => row.message_ts)).toEqual([rootTs, "1700000002.000100", "1700000005.000100"]);
    expect(kicks).toBe(3);
    const keys = (
      await org.database.query<{ thread_key: string; agent_id: string }>(
        "SELECT thread_key, agent_id FROM org_agent_direct_messages ORDER BY seq",
      )
    ).rows;
    expect(keys.map((row) => row.agent_id)).toEqual([agent.id, agent.id, agent.id]);
    expect(keys[0]?.thread_key).toBe(`agent:${agent.id}:C0DIRECT:${rootTs}`);
    expect(keys[1]?.thread_key).toBe(`agent:${agent.id}:C0DIRECT:${rootTs}`);
    expect((await org.database.query("SELECT id FROM org_slack_events")).rows).toEqual([{ id: "Ev0009" }]);

    await org.call("davi", "PATCH", `/admin/agents/${agent.id}/slack-channels/C0DIRECT`, { enabled: false });
    await receive(message({ ts: "1700000008.000100", text: "After disabling" }, "Ev0010"));
    expect(await rows(org)).toHaveLength(3);
  });
});

describe("the direct worker", () => {
  it("answers a channel message in the thread as the agent, and tells the webhook", async () => {
    const { org, agent, slack, turns, step, hooks, at } = await setup();
    const hook = CreatedAgentWebhook.parse(
      (
        await org.call("davi", "PUT", `/admin/agents/${agent.id}/webhook`, {
          url: "https://hooks.northwind.example.com/polen",
          format: "polen",
          events: ["answer.done"],
        })
      ).json,
    );
    const parsed = directMessageFrom(message({ text: "<@U0BOT> Which plan includes the reading report?" }), app);
    if (!parsed) throw new Error("expected a message");
    await enqueueSlackDirect(org.database, agent.id, parsed, at());

    await step();
    expect(turns.starts).toHaveLength(1);
    expect(turns.starts[0]?.agent).toEqual({ sub: `agent:${agent.id}`, email: agent.email, name: "Help Desk" });
    expect(turns.starts[0]?.turn).toMatchObject({
      requestId: expect.stringMatching(/^direct_[A-Za-z0-9_-]+$/),
      threadKey: `agent:${agent.id}:C0DIRECT:${rootTs}`,
      title: "Which plan includes the reading report?",
      thread: [],
    });
    expect(turns.starts[0]?.turn.text).toBe(
      "Message from Ada in a Slack channel:\n\nWhich plan includes the reading report?",
    );

    turns.answer("The **Plus** plan includes it.");
    await step(20);
    expect(slack.posts()).toEqual([
      { channel: "C0DIRECT", thread: rootTs, username: "Help Desk", text: "The *Plus* plan includes it." },
    ]);
    expect(await rows(org)).toEqual([
      expect.objectContaining({ source: "slack", status: "done", outcome: "answered", text: "" }),
    ]);

    expect(hooks).toHaveLength(1);
    expect(hooks[0]?.headers["x-polen-signature"]).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(hook.secret.length).toBeGreaterThan(30);
    expect(JSON.parse(hooks[0]?.body ?? "{}")).toMatchObject({
      event: "answer.done",
      agent: { slug: "help-desk", name: "Help Desk" },
      source: "slack",
      threadKey: `C0DIRECT:${rootTs}`,
      metadata: null,
      answer: "The **Plus** plan includes it.",
    });
    const view = CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}`)).json);
    expect(view.places.webhook).toMatchObject({ lastStatus: "200" });
  });

  it("tells a Standard Webhooks receiver only about API answers, not Slack ones", async () => {
    const { org, agent, turns, step, hooks, at } = await setup();
    await org.call("davi", "PUT", `/admin/agents/${agent.id}/webhook`, {
      url: "https://hooks.northwind.example.com/responses",
      events: ["answer.done"],
    });
    const parsed = directMessageFrom(message({ text: "<@U0BOT> Which plan includes the reading report?" }), app);
    if (!parsed) throw new Error("expected a message");
    await enqueueSlackDirect(org.database, agent.id, parsed, at());
    await step();
    turns.answer("The Plus plan.");
    await step(20);
    expect(await rows(org)).toEqual([
      expect.objectContaining({ source: "slack", status: "done", outcome: "answered" }),
    ]);
    expect(hooks).toEqual([]);
  });

  it("stays quiet in the thread when the agent chose not to answer, and still tells a failed turn", async () => {
    const { org, agent, slack, turns, step, hooks, at } = await setup();
    await org.call("davi", "PUT", `/admin/agents/${agent.id}/webhook`, {
      url: "https://hooks.northwind.example.com/polen",
      format: "polen",
      events: ["answer.done", "answer.failed"],
    });
    const thanks = directMessageFrom(message({ text: "<@U0BOT> Thanks, that solved it!" }), app);
    if (!thanks) throw new Error("expected a message");
    await enqueueSlackDirect(org.database, agent.id, thanks, at());
    await step();
    turns.answer("");
    await step(20);
    expect(slack.posts()).toEqual([]);
    expect(await rows(org)).toEqual([
      expect.objectContaining({ source: "slack", status: "done", outcome: "silent", error_code: null }),
    ]);
    expect(JSON.parse(hooks[0]?.body ?? "{}")).toMatchObject({ event: "answer.done", answer: "" });

    const question = directMessageFrom(
      message({ text: "<@U0BOT> Which plan includes the reading report?", ts: "1700000001.000100" }, "Ev0002"),
      app,
    );
    if (!question) throw new Error("expected a message");
    await enqueueSlackDirect(org.database, agent.id, question, at());
    await step();
    turns.fail("stopped");
    await step(20);
    expect(slack.posts()).toEqual([
      expect.objectContaining({ channel: "C0DIRECT", text: expect.stringContaining("I could not answer this time") }),
    ]);
    expect((await rows(org))[1]).toMatchObject({ status: "failed", error_code: "failed_stopped" });
    expect(JSON.parse(hooks[1]?.body ?? "{}")).toMatchObject({ event: "answer.failed", answer: null });
  });

  it("does not answer a stranger, a guest, a robot or an outside address, and says so only when it was called by name", async () => {
    const { org, agent, slack, turns, step, at } = await setup();
    const enqueue = async (user: string, ts: string, text: string, id: string) => {
      const parsed = directMessageFrom(message({ user, ts, text }, id), app);
      if (!parsed) throw new Error("expected a message");
      await enqueueSlackDirect(org.database, agent.id, parsed, at());
    };
    await enqueue("U0GUEST", "1700000001.000100", "A message from a guest", "Ev1");
    await enqueue("U0GUEST", "1700000002.000100", "<@U0BOT> a mention from a guest", "Ev2");
    await enqueue("U0TAIL", "1700000003.000100", "<@U0BOT> a lookalike address", "Ev3");
    await enqueue("U0OUT", "1700000004.000100", "<@U0BOT> an outsider", "Ev4");
    await enqueue("U0ROBOT", "1700000005.000100", "a robot", "Ev5");
    await step();
    await step();
    expect(turns.starts).toEqual([]);
    expect(
      slack
        .posts()
        .map((post) => post.thread)
        .sort(),
    ).toEqual(["1700000002.000100", "1700000003.000100"]);
    expect((await rows(org)).map((row) => row.outcome)).toEqual([
      "requester_not_allowed",
      "requester_not_allowed",
      "requester_not_allowed",
      "outside",
      "ignored",
    ]);
  });

  it("starts no turn for a paused agent or one over its cap", async () => {
    const { org, agent, slack, turns, step, at } = await setup();
    const enqueue = async (ts: string, id: string) => {
      const parsed = directMessageFrom(message({ ts, text: "<@U0BOT> hello" }, id), app);
      if (!parsed) throw new Error("expected a message");
      await enqueueSlackDirect(org.database, agent.id, parsed, at());
    };
    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { status: "paused" });
    await enqueue("1700000001.000100", "Ev1");
    await step();
    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { status: "active", dailyCapMicros: 1 });
    await org.database.query(
      `INSERT INTO org_usage (month, day, person_id, connection_id, model, engine, cost_micros, priced, token_id)
       VALUES ('2026-11', '2026-11-30', $1, 'conn', 'claude-sonnet-5-5', 'chat', 5, true, 'tok')`,
      [agent.id],
    );
    await enqueue("1700000002.000100", "Ev2");
    await step();
    expect(turns.starts).toEqual([]);
    expect((await rows(org)).map((row) => [row.status, row.error_code])).toEqual([
      ["failed", "agent_paused"],
      ["failed", "agent_over_cap"],
    ]);
    expect(slack.posts()).toHaveLength(2);
  });

  it("sends an answer that used person data to the author in a direct message", async () => {
    const { org, agent, slack, turns, step, at } = await setup();
    const parsed = directMessageFrom(message({ text: "What is on my calendar?" }), app);
    if (!parsed) throw new Error("expected a message");
    await enqueueSlackDirect(org.database, agent.id, parsed, at());
    await step();
    turns.answer("You have two meetings.", { usedData: true });
    await step(20);
    const posts = slack.posts();
    expect(posts[0]).toMatchObject({ channel: "DU0ADA", thread: null });
    expect(posts[0]?.text).toContain("You have two meetings.");
    expect(posts[1]).toMatchObject({ channel: "C0DIRECT", thread: rootTs });
    expect(posts[1]?.text).toContain("<@U0ADA>");
    expect(posts[1]?.text).not.toContain("two meetings");
  });

  it("backs off when the turn cannot start and gives up after the retry limit", async () => {
    const { org, agent, turns, step, at } = await setup();
    const parsed = directMessageFrom(message({ text: "Hello there" }), app);
    if (!parsed) throw new Error("expected a message");
    await enqueueSlackDirect(org.database, agent.id, parsed, at());
    turns.startError = new Error("gateway down");
    await step(1);
    expect((await rows(org))[0]?.status).toBe("queued");
    const due = await org.database.query<{ failures: number; next_attempt_at: Date }>(
      "SELECT failures, next_attempt_at FROM org_agent_direct_messages",
    );
    expect(due.rows[0]?.failures).toBe(1);
    for (let attempt = 0; attempt < 6; attempt += 1) await step(60);
    expect((await rows(org))[0]).toMatchObject({ status: "failed", error_code: "error_unknown" });
  });
});

describe("the direct worker for the API", () => {
  it("answers through the poll route and reports a failed turn", async () => {
    const { org, agent, turns, step, hooks } = await setup();
    await org.call("davi", "PUT", `/admin/agents/${agent.id}/webhook`, {
      url: "https://hooks.northwind.example.com/polen",
      format: "polen",
      events: ["answer.done", "answer.failed"],
    });
    const key = CreatedAgentApiKey.parse(
      (await org.call("davi", "POST", `/admin/agents/${agent.id}/api-keys`, { name: "Billing system" })).json,
    );
    const send = async (method: string, path: string, payload?: unknown) => {
      const response = await org.request(`/org/agents${path}`, {
        method,
        headers: { authorization: `Bearer ${key.token}`, "content-type": "application/json" },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      });
      return { status: response.status, json: (await response.json()) as Record<string, unknown> };
    };

    const first = await send("POST", "/help-desk/messages", {
      text: "Where is invoice 42?",
      threadKey: "ticket-9",
      metadata: { customer: "Contoso" },
    });
    await step();
    expect(turns.starts[0]).not.toHaveProperty("computer");
    expect(turns.starts[0]?.turn.threadKey).toMatch(/^agent:[A-Za-z0-9_-]+:api:[A-Za-z0-9_-]+:[0-9a-f]{32}$/);
    expect(turns.starts[0]?.turn.text).toBe("Where is invoice 42?\n\nContext from the caller:\ncustomer: Contoso");
    expect((await send("GET", `/help-desk/messages/${first.json.messageId as string}`)).json).toEqual({
      status: "working",
    });
    turns.answer("It shipped yesterday.");
    await step(20);
    expect((await send("GET", `/help-desk/messages/${first.json.messageId as string}`)).json).toEqual({
      status: "done",
      answer: "It shipped yesterday.",
    });
    expect(JSON.parse(hooks[0]?.body ?? "{}")).toMatchObject({
      event: "answer.done",
      source: "api",
      threadKey: "ticket-9",
      metadata: { customer: "Contoso" },
      messageId: first.json.messageId,
    });

    await org.call("davi", "PUT", `/admin/agents/${agent.id}/computer`, {
      imageKey: "requests",
      diskGi: 40,
      networkProfile: "reports-db",
      identityAudiences: [],
    });
    const second = await send("POST", "/help-desk/messages", { text: "And invoice 43?", threadKey: "ticket-9" });
    await step();
    expect(turns.starts[1]?.turn.threadKey).toBe(turns.starts[0]?.turn.threadKey);
    expect(turns.starts[1]?.computer).toEqual({ imageKey: "requests", diskGi: 40, networkProfile: "reports-db" });
    turns.fail("limit");
    await step(20);
    expect((await send("GET", `/help-desk/messages/${second.json.messageId as string}`)).json).toEqual({
      status: "failed",
      errorCode: "failed_limit",
    });
    expect(JSON.parse(hooks[1]?.body ?? "{}")).toMatchObject({
      event: "answer.failed",
      answer: null,
      metadata: {},
    });
  });
});

describe("the turn records of an agent", () => {
  const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

  it("keeps who ran, under which instructions, with which model and tools, and whether it spoke, and lists a conversation's turns for an admin", async () => {
    const { org, agent, turns, step } = await setup();
    const key = CreatedAgentApiKey.parse(
      (await org.call("davi", "POST", `/admin/agents/${agent.id}/api-keys`, { name: "Request desk" })).json,
    );
    const send = async (payload: unknown) => {
      const response = await org.request("/org/agents/help-desk/messages", {
        method: "POST",
        headers: { authorization: `Bearer ${key.token}`, "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      return (await response.json()) as { messageId: string };
    };

    const first = await send({
      text: "Where is invoice 42 for Lia Souza?",
      threadKey: "request-77",
      metadata: { customer: "Contoso" },
    });
    await step();
    const running = await org.call("davi", "GET", "/admin/agents/help-desk/turns?conversation=request-77");
    expect(running.status).toBe(200);
    expect(running.json).toMatchObject({
      agent: { id: agent.id, slug: "help-desk", instructions: { version: 1, hash: sha256("Answer briefly.") } },
      turns: [
        {
          messageId: first.messageId,
          responseId: `resp_${first.messageId}`,
          source: "api",
          conversationKey: "request-77",
          startedAt: "2026-11-30T12:00:00.000Z",
          endedAt: null,
          instructions: { version: 1, hash: sha256("Answer briefly.") },
          engineConversationId: "chat_helpdesk",
          outcome: null,
        },
      ],
    });

    turns.answer("", {
      report: {
        model: "claude-sonnet-5-5",
        tools: [
          { name: "desk__read_request", failed: false },
          { name: "desk__reply_to_request", failed: true },
        ],
        inputTokens: 900,
        outputTokens: 30,
        costMicros: 2500,
      },
    });
    await step(20);
    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { instructions: "Answer in one line." });
    const second = await send({ text: "And invoice 43?", threadKey: "request-77" });
    await step();
    turns.fail("limit");
    await step(20);

    const listed = await org.call("davi", "GET", "/admin/agents/help-desk/turns?conversation=request-77");
    expect(listed.json).toMatchObject({
      agent: { instructions: { version: 2, hash: sha256("Answer in one line.") } },
      turns: [
        {
          messageId: second.messageId,
          instructions: { version: 2, hash: sha256("Answer in one line.") },
          outcome: "failed_limit",
          errorCode: "failed_limit",
          model: null,
          tools: [],
          usage: null,
        },
        {
          messageId: first.messageId,
          receivedAt: "2026-11-30T12:00:00.000Z",
          startedAt: "2026-11-30T12:00:00.000Z",
          endedAt: "2026-11-30T12:00:05.000Z",
          durationMs: 5000,
          instructions: { version: 1, hash: sha256("Answer briefly.") },
          model: "claude-sonnet-5-5",
          tools: [
            { name: "desk__read_request", failed: false },
            { name: "desk__reply_to_request", failed: true },
          ],
          outcome: "silent",
          errorCode: null,
          usage: { inputTokens: 900, outputTokens: 30, costMicros: 2500 },
          langfuseTraceId: null,
        },
      ],
    });
    const stored = JSON.stringify((await org.database.query("SELECT * FROM org_agent_turns")).rows);
    expect(stored).not.toContain("invoice");
    expect(stored).not.toContain("Lia Souza");
    expect(stored).not.toContain("Contoso");

    const byResponse = await org.call("davi", "GET", `/admin/agents/${agent.id}/turns?message=resp_${first.messageId}`);
    expect((byResponse.json as { turns: { messageId: string }[] }).turns.map((turn) => turn.messageId)).toEqual([
      first.messageId,
    ]);
    const older = await org.call("davi", "GET", "/admin/agents/help-desk/turns?before=2026-11-30T12:00:01Z&limit=5");
    expect((older.json as { turns: { messageId: string }[] }).turns.map((turn) => turn.messageId)).toEqual([
      first.messageId,
    ]);
    expect((await org.call("ada", "GET", "/admin/agents/help-desk/turns")).status).toBe(403);
    expect((await org.call("davi", "GET", "/admin/agents/help-desk/turns?limit=500")).status).toBe(400);
    expect((await org.call("davi", "GET", "/admin/agents/nobody-here/turns")).status).toBe(404);
  });

  it("keeps a Slack message the agent never ran for, with why, and no instructions", async () => {
    const { org, agent, step, at } = await setup();
    const parsed = directMessageFrom(message({ user: "U0ROBOT", text: "a robot" }), app);
    if (!parsed) throw new Error("expected a message");
    await enqueueSlackDirect(org.database, agent.id, parsed, at());
    await step();
    const listed = await org.call("davi", "GET", `/admin/agents/${agent.id}/turns`);
    expect(listed.json).toMatchObject({
      turns: [
        {
          source: "slack",
          conversationKey: `C0DIRECT:${rootTs}`,
          startedAt: null,
          instructions: null,
          outcome: "ignored",
          engineConversationId: null,
        },
      ],
    });
  });

  it("points a turn at its Langfuse trace once the agent's computer uploaded the conversation, and only when tracing is on", async () => {
    const { org, agent, turns, step, at } = await setup();
    const parsed = directMessageFrom(message({ text: "<@U0BOT> hello" }), app);
    if (!parsed) throw new Error("expected a message");
    await enqueueSlackDirect(org.database, agent.id, parsed, at());
    await step();
    turns.answer("Hi!");
    await step(20);
    await org.database.query(
      `INSERT INTO org_audit_chats (id, device_id, chat_id, person_id, engine, started_at, last_at, incognito)
       VALUES ('audit-chat-1', 'computer:help-desk', 'chat_helpdesk', $1, 'moss', now(), now(), false)`,
      [agent.id],
    );
    const traced = await listAgentTurns(org.database, { agentId: agent.id, limit: 10, traced: true });
    expect(traced.map((turn) => [turn.outcome, turn.langfuseTraceId])).toEqual([
      ["answered", chatTraceId("audit-chat-1")],
    ]);
    const untraced = await listAgentTurns(org.database, { agentId: agent.id, limit: 10, traced: false });
    expect(untraced[0]?.langfuseTraceId).toBeNull();
  });
});
