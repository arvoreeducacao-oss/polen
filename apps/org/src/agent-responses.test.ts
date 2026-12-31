import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CompanyAgent,
  CreatedAgentApiKey,
  CreatedAgentWebhook,
  type AgentPrincipal,
  type AgentTurnStart,
  type SlackTurnStatus,
} from "@polen/shared";
import { AgentDirectWorker } from "./agent-direct.ts";
import { turnTextOf } from "./agent-responses.ts";
import type { AgentTurns } from "./agent-turns.ts";
import type { GatewayTurnAnswer } from "./slack/gateway-turns.ts";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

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

class FakeTurns implements AgentTurns {
  starts: { agent: AgentPrincipal; turn: AgentTurnStart }[] = [];
  answers: GatewayTurnAnswer[] = [];
  stops: string[] = [];
  onStart: (() => Promise<void>) | null = null;

  async start(agent: AgentPrincipal, turn: AgentTurnStart): Promise<GatewayTurnAnswer> {
    this.starts.push({ agent, turn });
    await this.onStart?.();
    return { kind: "status", status: status({ requestId: turn.requestId, state: "running" }) };
  }

  async status(): Promise<GatewayTurnAnswer> {
    return this.answers.shift() ?? { kind: "status", status: status({ state: "running" }) };
  }

  async stop(_agent: AgentPrincipal, requestId: string): Promise<GatewayTurnAnswer> {
    this.stops.push(requestId);
    return { kind: "status", status: status({ requestId, state: "running" }) };
  }

  answer(text: string): void {
    this.answers.push({ kind: "status", status: status({ answer: text }) });
  }

  fail(errorCode: string): void {
    this.answers.push({ kind: "status", status: status({ state: "failed", answer: null, errorCode }) });
  }
}

class LiveTurns implements AgentTurns {
  progress: string | undefined = undefined;
  stops: string[] = [];

  async start(): Promise<GatewayTurnAnswer> {
    return { kind: "refused", code: "unexpected" };
  }

  async status(_agent: AgentPrincipal, requestId: string): Promise<GatewayTurnAnswer> {
    return {
      kind: "status",
      status: status({
        requestId,
        state: "running",
        answer: null,
        ...(this.progress ? { progress: this.progress } : {}),
      }),
    };
  }

  async stop(_agent: AgentPrincipal, requestId: string): Promise<GatewayTurnAnswer> {
    this.stops.push(requestId);
    return { kind: "status", status: status({ requestId, state: "running", answer: null }) };
  }
}

type Hook = { url: string; headers: Record<string, string>; body: string };

async function setup(options: { waitMs?: number; fileFetch?: typeof fetch } = {}) {
  let clock = Date.parse("2026-12-06T12:00:00Z");
  const live = new LiveTurns();
  const org = await openTestOrg({
    agentTurns: live,
    people: ["davi"],
    fixedAdmins: ["davi"],
    now: () => clock,
    ...(options.waitMs !== undefined ? { responsesWaitMs: options.waitMs } : {}),
    ...(options.fileFetch ? { upstream: { fetch: options.fileFetch } } : {}),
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
  const other = await create("billing", "Billing");
  const keyOf = async (agentId: string) =>
    CreatedAgentApiKey.parse(
      (await org.call("davi", "POST", `/admin/agents/${agentId}/api-keys`, { name: "Orders system" })).json,
    ).token;
  const key = await keyOf(agent.id);
  const otherKey = await keyOf(other.id);
  const turns = new FakeTurns();
  const hooks: Hook[] = [];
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
    app: async () => null,
    turns,
    defaultLocale: "en",
    allowedDomains: ["northwind.example.com"],
    secretKey: org.secretKey,
    webhooks: {
      fetch: hookFetch,
      lookup: async () => ["203.0.113.10"],
      now: () => clock,
      sleep: async () => undefined,
    },
    now: () => clock,
    log: () => undefined,
  });
  const step = async (seconds = 5) => {
    await worker.runDue();
    await worker.deliveriesSettled();
    clock += seconds * 1000;
  };
  const send = async (
    method: string,
    path: string,
    payload?: unknown,
    headers: Record<string, string> = {},
    token: string = key,
  ) => {
    const response = await org.request(`/org/responses${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    return { status: response.status, json: (await response.json()) as Record<string, unknown> };
  };
  const rowCount = async () =>
    Number(
      (await org.database.query<{ total: string | number }>("SELECT count(*) AS total FROM org_agent_direct_messages"))
        .rows[0]?.total ?? 0,
    );
  return { org, agent, other, key, otherKey, turns, live, step, send, hooks, rowCount, at: () => clock };
}

function verifiesStandard(secret: string, hook: Hook): boolean {
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const content = `${hook.headers["webhook-id"]}.${hook.headers["webhook-timestamp"]}.${hook.body}`;
  return hook.headers["webhook-signature"] === `v1,${createHmac("sha256", key).update(content).digest("base64")}`;
}

describe("the OpenAI Responses API of an agent", () => {
  it("queues a background response, answers it, signs a Standard Webhooks event and serves the result", async () => {
    const { org, agent, turns, step, send, hooks, at } = await setup();
    const hook = CreatedAgentWebhook.parse(
      (
        await org.call("davi", "PUT", `/admin/agents/${agent.id}/webhook`, {
          url: "https://hooks.northwind.example.com/responses",
          events: ["answer.done", "answer.failed"],
        })
      ).json,
    );
    expect(hook.format).toBe("standard");
    expect(hook.secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);

    const created = await send("POST", "", {
      model: "help-desk",
      input: "Where is invoice 42?",
      background: true,
      metadata: { requestId: "REQ-7" },
      conversation: "REQ-7",
    });
    expect(created.status).toBe(200);
    expect(created.json).toMatchObject({
      object: "response",
      status: "queued",
      background: true,
      model: "help-desk",
      output: [],
      error: null,
      metadata: { requestId: "REQ-7" },
      conversation: { id: "REQ-7" },
      previous_response_id: null,
      created_at: Math.floor(at() / 1000),
      usage: null,
    });
    const id = created.json.id as string;
    expect(id).toMatch(/^resp_[A-Za-z0-9_-]+$/);

    await step();
    expect(turns.starts[0]?.turn.text).toBe("Where is invoice 42?\n\nContext from the caller:\nrequestId: REQ-7");
    expect((await send("GET", `/${id}`)).json).toMatchObject({ id, status: "in_progress", output: [] });

    turns.answer("It shipped yesterday.");
    await step(20);
    const done = await send("GET", `/${id}`);
    expect(done.json).toMatchObject({
      id,
      status: "completed",
      completed_at: expect.any(Number),
      output: [
        {
          type: "message",
          id: id.replace(/^resp_/, "msg_"),
          status: "completed",
          role: "assistant",
          content: [{ type: "output_text", text: "It shipped yesterday.", annotations: [] }],
        },
      ],
    });

    expect(hooks).toHaveLength(1);
    const delivered = hooks[0] as Hook;
    expect(delivered.headers["x-polen-signature"]).toBeUndefined();
    expect(delivered.headers["webhook-id"]).toBe(id.replace(/^resp_/, "wh_"));
    expect(delivered.headers["webhook-timestamp"]).toMatch(/^\d+$/);
    expect(delivered.headers["webhook-signature"]).toMatch(/^v1,[A-Za-z0-9+/]+=*$/);
    expect(verifiesStandard(hook.secret, delivered)).toBe(true);
    expect(verifiesStandard(hook.secret, { ...delivered, body: delivered.body.replace("resp_", "resp_x") })).toBe(
      false,
    );
    expect(JSON.parse(delivered.body)).toEqual({
      id: id.replace(/^resp_/, "evt_"),
      object: "event",
      type: "response.completed",
      created_at: expect.any(Number),
      data: { id },
    });

    const failing = await send("POST", "", { model: "help-desk", input: "And invoice 43?", background: true });
    await step();
    turns.fail("limit");
    await step(20);
    expect((await send("GET", `/${failing.json.id as string}`)).json).toMatchObject({
      status: "failed",
      output: [],
      error: { code: "model_error", message: "The agent could not answer (failed_limit)." },
    });
    expect(JSON.parse(hooks[1]?.body ?? "{}")).toMatchObject({
      type: "response.failed",
      data: { id: failing.json.id },
    });
  });

  it("completes a response with no output when the agent chose not to answer", async () => {
    const { org, agent, turns, step, send, hooks } = await setup();
    await org.call("davi", "PUT", `/admin/agents/${agent.id}/webhook`, {
      url: "https://hooks.northwind.example.com/responses",
      events: ["answer.done", "answer.failed"],
    });
    const created = await send("POST", "", {
      model: "help-desk",
      input: "Thanks, that solved it!",
      background: true,
      metadata: { requestId: "REQ-8" },
      conversation: "REQ-8",
    });
    const id = created.json.id as string;
    await step();
    turns.answer("");
    await step(20);
    expect((await send("GET", `/${id}`)).json).toMatchObject({ id, status: "completed", output: [], error: null });
    expect(JSON.parse(hooks[0]?.body ?? "{}")).toMatchObject({ type: "response.completed", data: { id } });
  });

  it("waits for the answer when the call is not in the background", async () => {
    const { turns, step, send, rowCount } = await setup();
    const pending = send("POST", "", {
      model: "help-desk",
      input: [{ role: "user", content: [{ type: "input_text", text: "Is the portal up?" }] }],
    });
    await vi.waitFor(async () => expect(await rowCount()).toBe(1));
    await step();
    turns.answer("Yes, it is.");
    await step(20);
    const answered = await pending;
    expect(answered.status).toBe(200);
    expect(answered.json).toMatchObject({
      status: "completed",
      background: false,
      output: [{ content: [{ type: "output_text", text: "Yes, it is." }] }],
    });
  });

  it("returns every field an Open Responses response object requires, and takes the key's agent without a model", async () => {
    const { send } = await setup({ waitMs: 0 });
    const answered = await send("POST", "", { input: "Is the portal up?", background: true });
    expect(answered.status).toBe(200);
    expect(Object.keys(answered.json).sort()).toEqual(
      [
        "id",
        "object",
        "created_at",
        "completed_at",
        "status",
        "incomplete_details",
        "model",
        "previous_response_id",
        "instructions",
        "output",
        "error",
        "tools",
        "tool_choice",
        "truncation",
        "parallel_tool_calls",
        "text",
        "top_p",
        "presence_penalty",
        "frequency_penalty",
        "top_logprobs",
        "temperature",
        "reasoning",
        "usage",
        "max_output_tokens",
        "max_tool_calls",
        "store",
        "background",
        "service_tier",
        "metadata",
        "safety_identifier",
        "prompt_cache_key",
        "conversation",
      ].sort(),
    );
    expect(answered.json).toMatchObject({
      model: "help-desk",
      tools: [],
      tool_choice: "none",
      top_p: 1,
      temperature: 1,
    });
  });

  it("streams the answer as Open Responses events", async () => {
    const { org, key, turns, step, rowCount } = await setup();
    const pending = org.request("/org/responses", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: "help-desk",
        input: [{ type: "message", role: "user", content: "Count to 3." }],
        stream: true,
      }),
    });
    await vi.waitFor(async () => expect(await rowCount()).toBe(1));
    await step();
    turns.answer("1, 2, 3.");
    await step(20);
    const response = await pending;
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const frames = (await response.text()).split("\n\n").filter((frame) => frame.includes("data:"));
    const events = frames.map((frame) => {
      const name = /^event: (.+)$/m.exec(frame)?.[1];
      const data = JSON.parse(/^data: (.+)$/m.exec(frame)?.[1] ?? "{}") as Record<string, unknown>;
      expect(data.type).toBe(name);
      return data;
    });
    expect(events.map((event) => event.type)).toEqual([
      "response.created",
      "response.in_progress",
      "response.output_item.added",
      "response.content_part.added",
      "response.output_text.delta",
      "response.output_text.done",
      "response.content_part.done",
      "response.output_item.done",
      "response.completed",
    ]);
    expect(events.map((event) => event.sequence_number)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(events[4]).toMatchObject({ output_index: 0, content_index: 0, delta: "1, 2, 3." });
    expect(events[8]).toMatchObject({
      response: { status: "completed", output: [{ content: [{ type: "output_text", text: "1, 2, 3." }] }] },
    });
  });

  it("answers with the response in progress when the wait runs out", async () => {
    const { send } = await setup({ waitMs: 0 });
    const answered = await send("POST", "", { model: "help-desk", input: "Is the portal up?" });
    expect(answered.status).toBe(200);
    expect(answered.json).toMatchObject({ status: "queued", background: false });
  });

  it("continues a thread from the previous response or the conversation, the same way as the first route", async () => {
    const { org, turns, step, send, key } = await setup();
    const first = await send("POST", "", { model: "help-desk", input: "Hi", background: true, conversation: "T-1" });
    await step();
    turns.answer("Hello.");
    await step(20);
    const next = await send("POST", "", {
      model: "help-desk",
      input: "Still there?",
      background: true,
      previous_response_id: first.json.id,
    });
    expect(next.json).toMatchObject({ previous_response_id: first.json.id, conversation: { id: "T-1" } });
    await step();
    expect(turns.starts[1]?.turn.threadKey).toBe(turns.starts[0]?.turn.threadKey);
    turns.answer("Yes.");
    await step(20);

    const old = await org.request("/org/agents/help-desk/messages", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ text: "One more", threadKey: "T-1" }),
    });
    const oldId = ((await old.json()) as { messageId: string }).messageId;
    await step();
    expect(turns.starts[2]?.turn.threadKey).toBe(turns.starts[0]?.turn.threadKey);
    expect((await send("GET", `/resp_${oldId}`)).json).toMatchObject({ id: `resp_${oldId}`, status: "in_progress" });

    const fresh = await send("POST", "", { model: "help-desk", input: "New topic", background: true });
    await step();
    expect(fresh.json.conversation).toBe(null);
    expect(turns.starts[3]?.turn.threadKey).not.toBe(turns.starts[0]?.turn.threadKey);

    const both = await send("POST", "", {
      model: "help-desk",
      input: "x",
      previous_response_id: first.json.id,
      conversation: { id: "T-1" },
    });
    expect(both.status).toBe(400);
    expect(both.json).toMatchObject({ error: { type: "invalid_request", param: "previous_response_id" } });
    const unknown = await send("POST", "", {
      model: "help-desk",
      input: "x",
      previous_response_id: "resp_unknown0001",
    });
    expect(unknown.status).toBe(400);
    expect(unknown.json).toMatchObject({ error: { code: "previous_response_not_found" } });
  });

  it("returns the same response for the same idempotency key", async () => {
    const { send, rowCount } = await setup();
    const body = { model: "help-desk", input: "Once", background: true };
    const first = await send("POST", "", body, { "idempotency-key": "order-42" });
    const again = await send("POST", "", body, { "idempotency-key": "order-42" });
    expect(again.json.id).toBe(first.json.id);
    expect(await rowCount()).toBe(1);
  });

  it("speaks Open Responses errors for a wrong key, another agent, streaming, tools, a paused agent and bad input", async () => {
    const { org, agent, other, otherKey, send } = await setup();
    const signedOut = await send("POST", "", { model: "help-desk", input: "x" }, {}, `pak_${"a".repeat(43)}`);
    expect(signedOut).toEqual({
      status: 401,
      json: {
        error: {
          message: "Incorrect API key provided.",
          type: "invalid_request",
          param: null,
          code: "invalid_api_key",
        },
      },
    });
    const elsewhere = await send("POST", "", { model: "help-desk", input: "x" }, {}, otherKey);
    expect(elsewhere.status).toBe(404);
    expect(elsewhere.json).toMatchObject({ error: { type: "not_found", code: "model_not_found", param: "model" } });
    expect((await send("POST", "", { model: "billing", input: "x" })).status).toBe(404);
    expect(
      (await send("POST", "", { model: "help-desk", input: "x", stream: true, background: true })).json,
    ).toMatchObject({ error: { param: "stream" } });
    const compact = await send("POST", "/compact", { input: "x" });
    expect(compact.status).toBe(400);
    expect(compact.json).toMatchObject({ error: { type: "invalid_request", code: "unsupported_endpoint" } });
    expect(
      (await send("POST", "", { model: "help-desk", input: "x", tools: [{ type: "web_search" }] })).json,
    ).toMatchObject({ error: { type: "invalid_request", param: "tools", code: "unsupported_parameter" } });
    const fileId = await send("POST", "", {
      input: [
        {
          role: "user",
          content: [
            { type: "input_text", text: "What is this?" },
            { type: "input_image", file_id: "file-abc" },
          ],
        },
      ],
    });
    expect(fileId.status).toBe(400);
    expect(fileId.json).toMatchObject({
      error: { type: "invalid_request", param: "input", code: "unsupported_value" },
    });
    const fromAssistant = await send("POST", "", {
      input: [
        { role: "assistant", content: [{ type: "input_image", image_url: "data:image/png;base64,AAAA" }] },
        { role: "user", content: "And now?" },
      ],
    });
    expect(fromAssistant.json).toMatchObject({ error: { param: "input", code: "unsupported_value" } });
    const plainAddress = await send("POST", "", {
      input: [
        { role: "user", content: [{ type: "input_file", file_url: "http://files.northwind.example.com/a.pdf" }] },
      ],
    });
    expect(plainAddress.json).toMatchObject({ error: { param: "input", code: "unsupported_value" } });
    const tooManyFiles = await send("POST", "", {
      input: [
        {
          role: "user",
          content: Array.from({ length: 11 }, () => ({ type: "input_image", image_url: "data:image/png;base64,AAAA" })),
        },
      ],
    });
    expect(tooManyFiles.json).toMatchObject({ error: { param: "input", code: "unsupported_value" } });
    expect(
      (await send("POST", "", { model: "help-desk", input: [{ role: "assistant", content: "Hi" }] })).json,
    ).toMatchObject({ error: { param: "input" } });
    expect((await send("POST", "", { model: "help-desk", input: [{ role: "user", content: 5 }] })).json).toMatchObject({
      error: { type: "invalid_request", param: "input" },
    });
    expect((await send("POST", "", { model: "help-desk", input: "x".repeat(8001) })).json).toMatchObject({
      error: { code: "string_above_max_length" },
    });
    const tooMany = Object.fromEntries(Array.from({ length: 17 }, (_, index) => [`k${index}`, "v"]));
    expect((await send("POST", "", { model: "help-desk", input: "x", metadata: tooMany })).status).toBe(400);
    expect((await send("GET", "/resp_missing00001")).status).toBe(404);
    expect((await send("GET", "/not-an-id")).json).toMatchObject({ error: { type: "not_found" } });

    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { status: "paused" });
    const paused = await send("POST", "", { model: "help-desk", input: "x" });
    expect(paused.status).toBe(409);
    expect(paused.json).toMatchObject({ error: { code: "agent_paused" } });
    expect(other.slug).toBe("billing");
  });
});

describe("images and files sent to an agent", () => {
  const png = Buffer.from("fake png bytes");
  const pdf = Buffer.from("%PDF-1.7 fake");
  const csv = Buffer.from("school,students\nNorthwind North,120\n");

  it("keeps each image and file with the message, hands them to the turn and serves them only to the agent", async () => {
    const fileFetch = vi.fn(async (input: string | URL | Request) =>
      String(input) === "https://files.northwind.example.com/export/students.csv"
        ? new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8" } })
        : new Response("missing", { status: 404 }),
    ) as unknown as typeof fetch;
    const { org, agent, other, turns, step, send } = await setup({ fileFetch });
    const created = await send("POST", "", {
      model: "help-desk",
      background: true,
      input: [
        {
          role: "user",
          content: [
            { type: "input_text", text: "The report page is blank, see the files." },
            { type: "input_image", image_url: `data:image/png;base64,${png.toString("base64")}`, detail: "auto" },
            { type: "input_file", filename: "contract.pdf", file_data: pdf.toString("base64") },
            { type: "input_file", file_url: "https://files.northwind.example.com/export/students.csv" },
          ],
        },
      ],
    });
    expect(created.status).toBe(200);
    await step();
    const turn = turns.starts[0]?.turn;
    expect(turn?.text).toBe("The report page is blank, see the files.");
    expect(turn?.files?.map(({ name, mime, size }) => ({ name, mime, size }))).toEqual([
      { name: "image", mime: "image/png", size: png.byteLength },
      { name: "contract.pdf", mime: "application/pdf", size: pdf.byteLength },
      { name: "students.csv", mime: "text/csv", size: csv.byteLength },
    ]);

    org.addOwner("moss-help-desk", { sub: `agent:${agent.id}`, email: agent.email, name: agent.name });
    org.addOwner("moss-billing", { sub: `agent:${other.id}`, email: other.email, name: other.name });
    const path = `/me/agent-files/${turn?.files?.[2]?.id}`;
    const served = await org.signed("help-desk", "GET", path);
    expect(served.status).toBe(200);
    expect(Buffer.from(await served.arrayBuffer())).toEqual(csv);
    expect((await org.signed("billing", "GET", path)).status).toBe(404);
    expect((await org.signed("davi", "GET", path)).status).toBe(404);
  });

  it("takes files with no text and refuses a file it cannot download or that is too large", async () => {
    const fileFetch = vi.fn(async (input: string | URL | Request) =>
      String(input).endsWith("huge.mp4")
        ? new Response("small", { headers: { "content-length": String(50 * 1024 * 1024) } })
        : new Response("missing", { status: 404 }),
    ) as unknown as typeof fetch;
    const { turns, step, send } = await setup({ fileFetch });
    const onlyFile = await send("POST", "", {
      background: true,
      input: [{ role: "user", content: [{ type: "input_file", filename: "notes.txt", file_data: "aGVsbG8=" }] }],
    });
    expect(onlyFile.status).toBe(200);
    await step();
    expect(turns.starts[0]?.turn.text).toBe("The caller sent files with no text.");
    expect(turns.starts[0]?.turn.files?.[0]).toMatchObject({ name: "notes.txt", mime: "text/plain", size: 5 });

    const missing = await send("POST", "", {
      input: [
        { role: "user", content: [{ type: "input_image", image_url: "https://files.northwind.example.com/a.png" }] },
      ],
    });
    expect(missing.status).toBe(400);
    expect(missing.json).toMatchObject({ error: { type: "invalid_request", code: "file_unavailable" } });
    const huge = await send("POST", "", {
      input: [
        { role: "user", content: [{ type: "input_video", video_url: "https://files.northwind.example.com/huge.mp4" }] },
      ],
    });
    expect(huge.json).toMatchObject({ error: { type: "invalid_request", code: "file_too_large" } });
  });
});

describe("files an agent sends back", () => {
  it("keeps the files the agent's computer uploads, cites them in the answer and serves them to the caller's key", async () => {
    const { org, agent, other, key, otherKey, turns, step, send } = await setup();
    const created = await send("POST", "", { model: "help-desk", background: true, input: "Make the report." });
    const id = String(created.json.id);
    await step();
    const turnId = String(turns.starts[0]?.turn.requestId);
    org.addOwner("moss-help-desk", { sub: `agent:${agent.id}`, email: agent.email, name: agent.name });
    org.addOwner("moss-billing", { sub: `agent:${other.id}`, email: other.email, name: other.name });
    const csv = Buffer.from("school,books\nNorthwind North,120\n");
    const upload = { turnId, name: "report.csv", mime: "text/csv", data: csv.toString("base64") };
    expect((await org.call("billing", "POST", "/me/agent-files", upload)).status).toBe(404);
    expect((await org.call("davi", "POST", "/me/agent-files", upload)).status).toBe(404);
    const first = await org.call("help-desk", "POST", "/me/agent-files", upload);
    expect(first.status).toBe(201);
    const again = await org.call("help-desk", "POST", "/me/agent-files", upload);
    expect(again.json).toEqual(first.json);
    const fileId = String((first.json as { id: string }).id);
    await org.call("help-desk", "POST", "/me/agent-files", {
      ...upload,
      name: "chart.html",
      mime: "text/html",
      data: Buffer.from("<script>1</script>").toString("base64"),
    });

    expect(((await send("GET", `/${id}`)).json.output as unknown[]).length).toBe(0);
    turns.answer("Here is the report.");
    await step();
    const done = await send("GET", `/${id}`);
    const content = (done.json.output as { content: { annotations: Record<string, unknown>[] }[] }[])[0]?.content[0];
    expect(content?.annotations).toEqual([
      {
        type: "container_file_citation",
        container_id: id,
        file_id: fileId,
        filename: "report.csv",
        start_index: 0,
        end_index: 0,
      },
      expect.objectContaining({ filename: "chart.html" }),
    ]);
    const path = `/org/responses/${id}/files/${fileId}/content`;
    const served = await org.request(path, { headers: { authorization: `Bearer ${key}` } });
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("text/csv");
    expect(Buffer.from(await served.arrayBuffer())).toEqual(csv);
    expect((await org.request(path, { headers: { authorization: `Bearer ${otherKey}` } })).status).toBe(404);
    const htmlId = String(content?.annotations[1]?.file_id);
    const html = await org.request(`/org/responses/${id}/files/${htmlId}/content`, {
      headers: { authorization: `Bearer ${key}` },
    });
    expect(html.headers.get("content-type")).toBe("application/octet-stream");
    expect(turns.starts[0]?.turn.files).toBeUndefined();
  });

  it("shows the line the agent wrote before its current tool while a background response runs", async () => {
    const { live, turns, step, send } = await setup();
    const created = await send("POST", "", { model: "help-desk", input: "Where is invoice 42?", background: true });
    const id = created.json.id as string;
    await step();
    expect((await send("GET", `/${id}`)).json).toMatchObject({ status: "in_progress", output: [] });

    live.progress = "Looking up invoice 42 in the orders system";
    expect((await send("GET", `/${id}`)).json).toMatchObject({
      status: "in_progress",
      output: [
        {
          type: "reasoning",
          id: id.replace(/^resp_/, "rs_"),
          summary: [{ type: "summary_text", text: "Looking up invoice 42 in the orders system" }],
        },
      ],
    });

    turns.answer("It shipped yesterday.");
    await step(20);
    const done = await send("GET", `/${id}`);
    expect(done.json).toMatchObject({ status: "completed" });
    expect((done.json.output as { type: string }[]).map((item) => item.type)).toEqual(["message"]);
  });

  it("cancels a running background response, stops its turn and sends no webhook", async () => {
    const { org, agent, live, turns, step, send, hooks } = await setup();
    await org.call("davi", "PUT", `/admin/agents/${agent.id}/webhook`, {
      url: "https://hooks.northwind.example.com/responses",
      events: ["answer.done", "answer.failed"],
    });
    const created = await send("POST", "", { model: "help-desk", input: "Where is invoice 42?", background: true });
    const id = created.json.id as string;
    await step();
    const turnId = turns.starts[0]?.turn.requestId;

    const cancelled = await send("POST", `/${id}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.json).toMatchObject({ id, status: "cancelled", output: [], error: null });
    expect(live.stops).toEqual([turnId]);

    turns.fail("stopped");
    await step(20);
    expect((await send("GET", `/${id}`)).json).toMatchObject({ status: "cancelled", error: null });
    expect((await send("POST", `/${id}/cancel`)).json).toMatchObject({ status: "cancelled" });
    expect(live.stops).toHaveLength(1);
    expect(hooks).toHaveLength(0);
  });

  it("cancels a queued response before its turn starts", async () => {
    const { turns, step, send } = await setup();
    const created = await send("POST", "", { model: "help-desk", input: "Where is invoice 42?", background: true });
    const id = created.json.id as string;
    expect((await send("POST", `/${id}/cancel`)).json).toMatchObject({ status: "cancelled" });
    await step();
    expect(turns.starts).toHaveLength(0);
  });

  it("stops a turn that started while its response was being cancelled", async () => {
    const { turns, step, send } = await setup();
    const created = await send("POST", "", { model: "help-desk", input: "Where is invoice 42?", background: true });
    const id = created.json.id as string;
    turns.onStart = async () => {
      await send("POST", `/${id}/cancel`);
    };
    await step();
    expect(turns.stops).toEqual([turns.starts[0]?.turn.requestId]);
    expect((await send("GET", `/${id}`)).json).toMatchObject({ status: "cancelled" });
  });

  it("refuses to cancel a response that is not in the background, or of another agent", async () => {
    const { otherKey, send } = await setup({ waitMs: 0 });
    const created = await send("POST", "", { model: "help-desk", input: "Where is invoice 42?" });
    const id = created.json.id as string;
    expect((await send("POST", `/${id}/cancel`)).status).toBe(400);
    const background = await send("POST", "", { model: "help-desk", input: "And 43?", background: true });
    expect((await send("POST", `/${background.json.id as string}/cancel`, undefined, {}, otherKey)).status).toBe(404);
  });

  it("leaves a finished response as it was when asked to cancel it", async () => {
    const { turns, step, send } = await setup();
    const created = await send("POST", "", { model: "help-desk", input: "Where is invoice 42?", background: true });
    const id = created.json.id as string;
    await step();
    turns.answer("It shipped yesterday.");
    await step(20);
    expect((await send("POST", `/${id}/cancel`)).json).toMatchObject({ status: "completed" });
  });
});

describe("the text a response hands to the agent", () => {
  it("keeps a plain input as it is", () => {
    expect(turnTextOf("Where is invoice 42?", null)).toBe("Where is invoice 42?");
  });

  it("puts the new message first, then the earlier messages, then the caller's instructions", () => {
    const text = turnTextOf(
      [
        { role: "developer", content: "Answer in English." },
        { role: "user", content: "Hi" },
        { role: "assistant", content: [{ type: "output_text", text: "Hello." }] },
        { type: "message", role: "user", content: [{ type: "input_text", text: "Where is invoice 42?" }] },
      ],
      "Be brief.",
    );
    expect(text).toBe(
      [
        "Where is invoice 42?",
        "Earlier in this conversation, oldest first:\nUser: Hi\nAssistant: Hello.",
        "Instructions from the caller:\nBe brief.\nAnswer in English.",
      ].join("\n\n"),
    );
  });
});
