import { afterEach, describe, expect, it, vi } from "vitest";
import { deriveDesktopOrgKey, deviceHeaders, signDeviceCall } from "@polen/identity/device";
import { CompanyEventPage, MyCompany, ProxyToken } from "@polen/shared";
import {
  UsageMeter,
  chargedUsage,
  outputTokensPerImage,
  outputTokensWhenUnbounded,
  streamedTextLength,
  usageFromEvent,
  worstCaseUsage,
} from "./meter.ts";
import { monthAndDay } from "./month.ts";
import { hashToken } from "./tokens.ts";
import type { LlmTraces } from "./llm-traces.ts";
import { openTestOrg, recordedTraces, type TestOrg } from "./test-org.ts";

const companyKey = "sk-northwind-company-0123456789";
const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

type Sent = { url: string; headers: Headers; body: string };

const defaultModels = [
  { id: "claude-sonnet-5-5", display_name: "Sonnet 5.5" },
  { id: "claude-opus-5-5", display_name: "Opus 5.5" },
  { id: "gpt-5.5" },
];

function fakeProviders(answer: (sent: Sent) => Response | Promise<Response>, models: unknown[] = defaultModels) {
  const sent: Sent[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/models") || url.includes("/v1/models?")) {
      return new Response(JSON.stringify({ data: models }));
    }
    const body = init?.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : String(init?.body ?? "");
    const call = { url, headers: new Headers(init?.headers), body };
    sent.push(call);
    return answer(call);
  }) as typeof fetch;
  return { sent, fetchImpl };
}

const messageAnswer = () =>
  new Response(JSON.stringify({ id: "msg_1", type: "message", usage: { input_tokens: 1000, output_tokens: 500 } }), {
    headers: { "content-type": "application/json" },
  });

async function setup(
  options: {
    answer?: (sent: Sent) => Response | Promise<Response>;
    models?: unknown[];
    internalUrl?: string | null;
    publicUrl?: string | null;
    traces?: LlmTraces;
  } = {},
) {
  const providers = fakeProviders(options.answer ?? messageAnswer, options.models);
  const org = await openTestOrg({
    people: ["iara", "caio", "davi"],
    fixedAdmins: ["davi"],
    upstream: { fetch: providers.fetchImpl },
    ...(options.traces ? { traces: options.traces } : {}),
    ...(options.internalUrl === undefined ? {} : { internalUrl: options.internalUrl }),
    ...(options.publicUrl === undefined ? {} : { publicUrl: options.publicUrl }),
  });
  orgs.push(org);
  const me = async (who: string) => MyCompany.parse((await org.call(who, "GET", "/me")).json);
  const iara = (await me("iara")).person.id;
  await me("caio");
  const eng = String((await org.call("davi", "POST", "/admin/groups", { name: "Engineering" })).json.id);
  await org.call("davi", "POST", `/admin/groups/${eng}/members`, { add: [iara], remove: [] });
  const anthropic = String(
    (
      await org.call("davi", "POST", "/admin/connections", {
        provider: "anthropic",
        key: companyKey,
        audience: { everyone: true },
      })
    ).json.id,
  );
  const opus = encodeURIComponent(`model:${anthropic}:claude-opus-5-5`);
  await org.call("davi", "PUT", `/admin/models/${opus}`, { audience: { everyone: false, groupIds: [eng] } });
  const token = async (who: string, input: Record<string, unknown> = {}) =>
    org.call(who, "POST", "/engine/proxy-tokens", {
      engine: "chat",
      connectionId: anthropic,
      sessionId: "chat-1",
      ...input,
    });
  const messages = (bearer: string, model: string, extra: Record<string, string> = {}) =>
    org.request(`/org/v1/connections/${anthropic}/anthropic/v1/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${bearer}`,
        "anthropic-version": "2023-06-01",
        ...extra,
      },
      body: JSON.stringify({ model, max_tokens: 10, messages: [{ role: "user", content: "Hi" }] }),
    });
  return { org, providers, me, iara, eng, anthropic, token, messages };
}

describe("reading usage from an answer", () => {
  it("reads Anthropic and OpenAI answers, whole or streamed", () => {
    const target = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    expect(
      usageFromEvent(
        "anthropic",
        { usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3 } },
        target,
      ),
    ).toBe(true);
    expect(target).toEqual({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 3, cacheWriteTokens: 0 });

    const streamed = new UsageMeter("anthropic", "text/event-stream");
    const encoder = new TextEncoder();
    const sse = [
      'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":20,"output_tokens":1}}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"text":"Hel',
      'lo"}}\n\nevent: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":42}}\n\n',
    ];
    for (const part of sse) streamed.push(encoder.encode(part));
    expect(streamed.finish()).toEqual({ inputTokens: 20, outputTokens: 42, cacheReadTokens: 0, cacheWriteTokens: 0 });

    const chat = new UsageMeter("openai", "text/event-stream");
    chat.push(encoder.encode('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n'));
    chat.push(
      encoder.encode(
        'data: {"choices":[],"usage":{"prompt_tokens":100,"completion_tokens":7,"prompt_tokens_details":{"cached_tokens":40}}}\n\ndata: [DONE]\n\n',
      ),
    );
    expect(chat.finish()).toEqual({ inputTokens: 60, outputTokens: 7, cacheReadTokens: 40, cacheWriteTokens: 0 });

    const gatewayWrite = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    expect(
      usageFromEvent(
        "openai",
        {
          usage: {
            prompt_tokens: 11615,
            completion_tokens: 4,
            prompt_tokens_details: { cached_tokens: 0 },
            cache_creation_input_tokens: 11611,
          },
        },
        gatewayWrite,
      ),
    ).toBe(true);
    expect(gatewayWrite).toEqual({ inputTokens: 4, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 11611 });

    const responses = new UsageMeter("openai", "text/event-stream");
    responses.push(
      encoder.encode('data: {"type":"response.completed","response":{"usage":{"input_tokens":9,"output_tokens":4}}}\n'),
    );
    expect(responses.finish()).toMatchObject({ inputTokens: 9, outputTokens: 4 });

    const nothing = new UsageMeter("openai", "application/json");
    nothing.push(encoder.encode('{"data":[]}'));
    expect(nothing.finish()).toBeNull();
  });

  it("reads only the top-level usage of a whole answer, at any size and in any chunking", () => {
    const encoder = new TextEncoder();
    const decoy = { input_tokens: 1, output_tokens: 1 };
    const whole = JSON.stringify({
      id: "msg_9",
      metadata: { usage: decoy },
      content: [{ type: "text", text: `"usage":${JSON.stringify(decoy)}\\${"x".repeat(5 * 1024 * 1024)}` }],
      usage: { input_tokens: 1200, output_tokens: 900, cache_read_input_tokens: 30 },
    });
    const read = (text: string, size: number, contentType = "application/json") => {
      const meter = new UsageMeter("anthropic", contentType);
      const bytes = encoder.encode(text);
      for (let start = 0; start < bytes.length; start += size) meter.push(bytes.slice(start, start + size));
      return meter.finish();
    };
    const expected = { inputTokens: 1200, outputTokens: 900, cacheReadTokens: 30, cacheWriteTokens: 0 };
    expect(read(whole, 7919)).toEqual(expected);
    expect(read(whole, 1024 * 1024)).toEqual(expected);

    const small = JSON.stringify({
      content: [{ type: "text", text: 'a "quote", a \\ and {"usage":{"input_tokens":2,"output_tokens":2}}' }],
      usage: { input_tokens: 40, output_tokens: 7 },
    });
    expect(read(small, 1)).toMatchObject({ inputTokens: 40, outputTokens: 7 });
    expect(read(JSON.stringify({ choices: [{ usage: decoy }] }), 3)).toBeNull();
    expect(read(JSON.stringify({ id: "resp_1", status: "queued", usage: null }), 5)).toBeNull();
    expect(read(JSON.stringify({ usage: {} }), 5)).toBeNull();
    expect(read(`{"usage":${JSON.stringify(decoy)}}`, 4, "text/plain")).toBeNull();
    expect(read(`[{"usage":${JSON.stringify(decoy)}}]`, 4)).toBeNull();
    expect(read(whole.slice(0, whole.length - 200), 65536)).toBeNull();
  });

  it("counts the text a stream carried, in every provider's shape", () => {
    expect(streamedTextLength({ choices: [{ delta: { content: "Hello" } }, { delta: { content: "Hi" } }] })).toBe(7);
    expect(streamedTextLength({ type: "content_block_delta", delta: { type: "text_delta", text: "Hello" } })).toBe(5);
    expect(streamedTextLength({ type: "response.output_text.delta", item_id: "msg_1", delta: "Hey" })).toBe(3);
    expect(
      streamedTextLength({
        choices: [{ delta: { tool_calls: [{ id: "call_1", function: { arguments: '{"a":1}' } }] } }],
      }),
    ).toBe(7);
    expect(streamedTextLength({ id: "chatcmpl-1", model: "gpt-5", object: "chat.completion.chunk" })).toBe(0);

    const meter = new UsageMeter("openai", "text/event-stream");
    meter.push(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"abcdefg"}}]}\n\n'));
    expect(meter.streamedOutputTokens()).toBe(3);
  });

  it("charges a stream cut short for what it carried, and anything else it cannot read at the most", () => {
    const worstCase = { inputTokens: 500, outputTokens: 4000, cacheReadTokens: 0, cacheWriteTokens: 0 };
    const reported = { inputTokens: 20, outputTokens: 1, cacheReadTokens: 5, cacheWriteTokens: 0 };
    const final = { inputTokens: 20, outputTokens: 90, cacheReadTokens: 5, cacheWriteTokens: 0 };

    expect(
      chargedUsage({ usage: final, cutShort: false, streaming: true, streamedOutputTokens: 30, worstCase }),
    ).toEqual({ usage: final, estimated: false });
    expect(
      chargedUsage({ usage: null, cutShort: false, streaming: true, streamedOutputTokens: 30, worstCase }),
    ).toEqual({ usage: worstCase, estimated: true });
    expect(chargedUsage({ usage: null, cutShort: true, streaming: false, streamedOutputTokens: 0, worstCase })).toEqual(
      {
        usage: worstCase,
        estimated: true,
      },
    );
    expect(
      chargedUsage({ usage: reported, cutShort: true, streaming: true, streamedOutputTokens: 30, worstCase }),
    ).toEqual({ usage: { ...reported, outputTokens: 30 }, estimated: true });
    expect(chargedUsage({ usage: null, cutShort: true, streaming: true, streamedOutputTokens: 30, worstCase })).toEqual(
      {
        usage: { inputTokens: 500, outputTokens: 30, cacheReadTokens: 0, cacheWriteTokens: 0 },
        estimated: true,
      },
    );
    expect(
      chargedUsage({ usage: null, cutShort: true, streaming: true, streamedOutputTokens: 99_999, worstCase }).usage
        .outputTokens,
    ).toBe(4000);
    expect(
      chargedUsage({ usage: final, cutShort: true, streaming: true, streamedOutputTokens: 30, worstCase }),
    ).toEqual({ usage: final, estimated: false });
  });

  it("prices a call it cannot read at the most it could have cost", () => {
    expect(worstCaseUsage("/v1/messages", { max_tokens: 2000 }, 4001)).toEqual({
      inputTokens: 1001,
      outputTokens: 2000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    expect(
      worstCaseUsage("/v1/chat/completions", { n: 4, max_tokens: 50, max_completion_tokens: 300 }, 8),
    ).toMatchObject({ inputTokens: 2, outputTokens: 1200 });
    expect(worstCaseUsage("/v1/responses", { max_tokens: 1 }, 0)).toMatchObject({
      outputTokens: outputTokensWhenUnbounded,
    });
    expect(worstCaseUsage("/v1/images/generations", { n: 3, max_tokens: 1 }, 0)).toMatchObject({
      outputTokens: 3 * outputTokensPerImage,
    });
    expect(worstCaseUsage("/v1/audio/transcriptions", null, 1_000_000)).toMatchObject({
      inputTokens: 250_000,
      outputTokens: outputTokensWhenUnbounded,
    });
    const absurd = worstCaseUsage("/v1/chat/completions", { n: 1e300, max_tokens: 1e300 }, 0);
    expect(Number.isSafeInteger((absurd.outputTokens * 1_000_000_000) / 1_000_000)).toBe(true);
  });
});

describe("tokens for the company key", () => {
  it("issues a token per run with the address to use, and only for what the person may use", async () => {
    const { org, token, anthropic, eng } = await setup();
    const issued = await token("iara");
    expect(issued.status).toBe(201);
    const parsed = ProxyToken.parse(issued.json);
    expect(parsed).toMatchObject({
      family: "anthropic",
      baseUrl: `http://org.test/org/v1/connections/${anthropic}/anthropic`,
    });
    expect(parsed.token).toMatch(/^polenp_/);
    expect((await token("iara", { engine: "claude_code" })).status).toBe(403);
    expect((await token("iara", { engine: "codex" })).status).toBe(403);
    await org.call("davi", "PUT", `/admin/models/${encodeURIComponent("engine:claude_code")}`, {
      audience: { everyone: false, groupIds: [eng] },
    });
    expect((await token("iara", { engine: "claude_code" })).status).toBe(201);
    expect((await token("caio", { engine: "claude_code" })).status).toBe(403);
    expect((await token("iara", { connectionId: "no-such-conn-1" })).status).toBe(404);
    const stored = await org.database.query<{ token_hash: string }>("SELECT token_hash FROM org_proxy_tokens");
    expect(JSON.stringify(stored.rows)).not.toContain(parsed.token);
  });

  it("revokes a token only for the device that asked, and the proxy stops taking it", async () => {
    const { token, org, messages } = await setup();
    const issued = ProxyToken.parse((await token("iara")).json);
    expect((await org.call("caio", "DELETE", `/engine/proxy-tokens/${issued.id}`)).status).toBe(404);
    expect((await messages(issued.token, "claude-sonnet-5-5")).status).toBe(200);
    expect((await org.call("iara", "DELETE", `/engine/proxy-tokens/${issued.id}`)).status).toBe(204);
    const refused = await messages(issued.token, "claude-sonnet-5-5");
    expect(refused.status).toBe(401);
    expect(await refused.json()).toMatchObject({ type: "error", error: { type: "polen_token_expired" } });
  });

  it("still takes a token that was issued under the old prefix", async () => {
    const { token, org, messages } = await setup();
    const issued = ProxyToken.parse((await token("iara")).json);
    const legacy = issued.token.replace(/^polenp_/, "mossp_");
    await org.database.query("UPDATE org_proxy_tokens SET token_hash = $1 WHERE id = $2", [
      hashToken(legacy),
      issued.id,
    ]);
    expect((await messages(legacy, "claude-sonnet-5-5")).status).toBe(200);
  });

  it("says unavailable when the service does not know its own address", async () => {
    const { token } = await setup({ internalUrl: null });
    expect((await token("iara")).status).toBe(503);
  });

  it("gives a desktop the gateway's public proxy address, since it cannot reach the service inside the cluster", async () => {
    const desktopToken = async (org: TestOrg, connectionId: string) => {
      const desktop = { kind: "desktop", computer: "moss-iara", id: "dev_abcdefghijklmnop" } as const;
      const body = JSON.stringify({ engine: "chat", connectionId, sessionId: "chat-1" });
      const target = "/org/api/engine/proxy-tokens";
      return org.request(target, {
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          ...deviceHeaders(
            signDeviceCall({
              key: deriveDesktopOrgKey(org.master, desktop),
              device: desktop,
              method: "POST",
              target,
              body,
            }),
          ),
        },
      });
    };
    const { org, anthropic, token } = await setup();
    const fromDesktop = await desktopToken(org, anthropic);
    expect(fromDesktop.status).toBe(201);
    expect(ProxyToken.parse(await fromDesktop.json()).baseUrl).toBe(
      `https://polen.northwind.example.com/gateway/org/v1/connections/${anthropic}/anthropic`,
    );
    expect(ProxyToken.parse((await token("iara")).json).baseUrl).toBe(
      `http://org.test/org/v1/connections/${anthropic}/anthropic`,
    );

    const withoutPublic = await setup({ publicUrl: null });
    expect((await desktopToken(withoutPublic.org, withoutPublic.anthropic)).status).toBe(503);
    expect((await withoutPublic.token("iara")).status).toBe(201);
  });
});

describe("the model proxy", () => {
  it("sends the request with the company key, never the person's token, and meters the answer", async () => {
    const { token, messages, providers, org, iara } = await setup();
    const issued = ProxyToken.parse((await token("iara")).json);
    const answer = await messages(issued.token, "claude-sonnet-5-5", {
      "x-forwarded-for": "10.0.0.9",
      cookie: "session=1",
    });
    expect(answer.status).toBe(200);
    expect(await answer.json()).toMatchObject({ id: "msg_1" });
    const sent = providers.sent.at(-1);
    expect(sent?.url).toBe("https://api.anthropic.com/v1/messages");
    expect(sent?.headers.get("x-api-key")).toBe(companyKey);
    expect(sent?.headers.get("anthropic-version")).toBe("2023-06-01");
    expect(sent?.headers.get("authorization")).toBeNull();
    expect(sent?.headers.get("cookie")).toBeNull();
    expect(sent?.headers.get("x-forwarded-for")).toBeNull();
    expect(JSON.stringify([...(sent?.headers.entries() ?? [])])).not.toContain(issued.token);
    expect(JSON.parse(sent?.body ?? "{}")).toMatchObject({ model: "claude-sonnet-5-5" });

    const usage = await org.database.query<{
      person_id: string;
      model: string;
      cost_micros: string;
      priced: boolean;
      engine: string;
      estimated: boolean;
    }>("SELECT person_id, model, cost_micros::int AS cost_micros, priced, engine, estimated FROM org_usage");
    expect(usage.rows).toEqual([
      {
        person_id: iara,
        model: "claude-sonnet-5-5",
        cost_micros: 7000,
        priced: true,
        engine: "chat",
        estimated: false,
      },
    ]);
  });

  it("traces each call on the company key, failures included, and never an incognito one", async () => {
    const traces = recordedTraces();
    let failing = false;
    const { token, messages } = await setup({
      traces,
      answer: () => (failing ? new Response('{"type":"error"}', { status: 529 }) : messageAnswer()),
    });
    const send = async (bearer: string) => {
      const answer = await messages(bearer, "claude-sonnet-5-5");
      await answer.text();
      return answer.status;
    };
    const issued = ProxyToken.parse((await token("iara")).json);
    expect(await send(issued.token)).toBe(200);
    failing = true;
    expect(await send(issued.token)).toBe(529);
    failing = false;
    const incognito = ProxyToken.parse((await token("iara", { incognitoId: "incognito-1" })).json);
    expect(await send(incognito.token)).toBe(200);

    expect(traces.calls).toHaveLength(2);
    expect(traces.calls[0]).toMatchObject({
      userEmail: "iara@northwind.example.com",
      engine: "chat",
      provider: "anthropic",
      route: "/v1/messages",
      model: "claude-sonnet-5-5",
      usage: { inputTokens: 1000, outputTokens: 500 },
      costMicros: 7000,
      outcome: "ok",
      failure: null,
    });
    expect(traces.calls[1]).toMatchObject({
      usage: null,
      costMicros: null,
      outcome: "failed",
      failure: "The provider answered 529",
    });
    expect(JSON.stringify(traces.calls)).not.toMatch(/"Hi\b/);
  });

  it("streams the answer back untouched and meters it once it ends", async () => {
    const sse =
      'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":2000,"output_tokens":1}}}\n\n' +
      'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":100}}\n\n';
    const { token, messages, org } = await setup({
      answer: () => new Response(sse, { headers: { "content-type": "text/event-stream" } }),
    });
    const issued = ProxyToken.parse((await token("iara")).json);
    const answer = await messages(issued.token, "claude-sonnet-5-5");
    expect(answer.headers.get("content-type")).toBe("text/event-stream");
    expect(await answer.text()).toBe(sse);
    const usage = await org.database.query<{ input_tokens: number; output_tokens: number; cost_micros: number }>(
      "SELECT input_tokens::int AS input_tokens, output_tokens::int AS output_tokens, cost_micros::int AS cost_micros FROM org_usage",
    );
    expect(usage.rows).toEqual([{ input_tokens: 2000, output_tokens: 100, cost_micros: 5000 }]);
  });

  it("refuses in the provider's own error shape, with the reason first, so a CLI prints it", async () => {
    const { token, messages, org, anthropic } = await setup();
    const caio = ProxyToken.parse((await token("caio")).json);
    const refused = await messages(caio.token, "claude-opus-5-5");
    expect(refused.status).toBe(403);
    expect(refused.headers.get("x-polen-refusal")).toBe("model_not_allowed");
    const body = (await refused.json()) as { type: string; error: { type: string; message: string } };
    expect(body.type).toBe("error");
    expect(body.error.type).toBe("polen_model_not_allowed");
    expect(body.error.message.startsWith("polen_model_not_allowed: ")).toBe(true);

    expect((await messages("mossp_not-a-real-token", "claude-sonnet-5-5")).status).toBe(401);
    const otherPath = await org.request(`/org/v1/connections/${anthropic}/anthropic/v1/complete`, {
      method: "POST",
      headers: { authorization: `Bearer ${caio.token}` },
      body: "{}",
    });
    expect(otherPath.status).toBe(404);
    expect(await otherPath.json()).toMatchObject({ error: { type: "polen_not_found" } });
    const wrongConnection = await org.request("/org/v1/connections/another-conn-1/anthropic/v1/messages", {
      method: "POST",
      headers: { authorization: `Bearer ${caio.token}`, "content-type": "application/json" },
      body: JSON.stringify({ model: "claude-sonnet-5-5" }),
    });
    expect(wrongConnection.status).toBe(403);
    expect(wrongConnection.headers.get("x-polen-refusal")).toBe("connection_not_allowed");
  });

  it("stops at the limit, logs the crossing, and lets the next month start fresh", async () => {
    const { token, messages, org } = await setup();
    await org.call("davi", "PUT", "/admin/limits", {
      subject: { kind: "default" },
      perPersonMicros: 5000,
      totalMicros: null,
    });
    const caio = ProxyToken.parse((await token("caio")).json);
    const first = await messages(caio.token, "claude-sonnet-5-5");
    expect(first.status).toBe(200);
    await first.text();
    const blocked = await messages(caio.token, "claude-sonnet-5-5");
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({ error: { type: "polen_limit_reached" } });
    expect(MyCompany.parse((await org.call("caio", "GET", "/me")).json).limit.limitMicros).toBe(5000);
    const events = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?limit=1")).json);
    expect(events.events[0]).toMatchObject({
      action: "limit_reached",
      actor: { kind: "system" },
      object: { kind: "person", label: "caio@northwind.example.com" },
      from: { kind: "automatic" },
    });
    await org.database.query("UPDATE org_usage SET month = '2000-01'");
    expect((await messages(caio.token, "claude-sonnet-5-5")).status).toBe(200);
  });

  it("marks the connection failing when the provider refuses the company key", async () => {
    const { token, messages, org, anthropic } = await setup({
      answer: () =>
        new Response(JSON.stringify({ type: "error", error: { type: "authentication_error" } }), { status: 401 }),
    });
    const issued = ProxyToken.parse((await token("iara")).json);
    expect((await messages(issued.token, "claude-sonnet-5-5")).status).toBe(401);
    const connection = (await org.call("davi", "GET", "/admin/connections")).json as {
      connections: { id: string; status: string; failure: { reason: string } | null }[];
    };
    expect(connection.connections.find((item) => item.id === anthropic)).toMatchObject({
      status: "failing",
      failure: { reason: "key_refused" },
    });
  });
});

type UsageRow = { input_tokens: number; output_tokens: number; cost_micros: number; estimated: boolean };

const usageRows = async (org: TestOrg) =>
  (
    await org.database.query<UsageRow>(
      `SELECT input_tokens::int AS input_tokens, output_tokens::int AS output_tokens,
         cost_micros::int AS cost_micros, estimated FROM org_usage ORDER BY id`,
    )
  ).rows;

const sonnetCost = (usage: { input: number; output: number }) =>
  Math.round((usage.input * 2_000_000 + usage.output * 10_000_000) / 1_000_000);

describe("metering every call on the company key", () => {
  it("meters a whole answer far larger than any buffer from the usage it carries", async () => {
    const big = JSON.stringify({
      id: "msg_big",
      type: "message",
      content: [{ type: "text", text: "y".repeat(6 * 1024 * 1024) }],
      usage: { input_tokens: 1000, output_tokens: 500 },
    });
    const { token, messages, org } = await setup({
      answer: () => new Response(big, { headers: { "content-type": "application/json" } }),
    });
    const issued = ProxyToken.parse((await token("iara")).json);
    const answer = await messages(issued.token, "claude-sonnet-5-5");
    expect((await answer.text()).length).toBe(big.length);
    expect(await usageRows(org)).toEqual([
      { input_tokens: 1000, output_tokens: 500, cost_micros: 7000, estimated: false },
    ]);
  });

  it("charges the most the call could cost, marked estimated, when the answer carries no usage", async () => {
    const { token, messages, org, providers } = await setup({
      answer: () =>
        new Response(JSON.stringify({ id: "msg_4", type: "message", content: [] }), {
          headers: { "content-type": "application/json" },
        }),
    });
    const issued = ProxyToken.parse((await token("iara")).json);
    const answer = await messages(issued.token, "claude-sonnet-5-5");
    expect(answer.status).toBe(200);
    await answer.text();
    const input = Math.ceil(new TextEncoder().encode(providers.sent.at(-1)?.body ?? "").length / 4);
    expect(await usageRows(org)).toEqual([
      { input_tokens: input, output_tokens: 10, cost_micros: sonnetCost({ input, output: 10 }), estimated: true },
    ]);
  });

  it("charges the most the call could cost when the caller leaves before the usage arrives", async () => {
    const { token, messages, org } = await setup({
      answer: () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"id":"msg_5","content":[{"type":"text","text":"Hel'));
            },
          }),
          { headers: { "content-type": "application/json" } },
        ),
    });
    const issued = ProxyToken.parse((await token("iara")).json);
    const answer = await messages(issued.token, "claude-sonnet-5-5");
    const reader = answer.body?.getReader();
    await reader?.read();
    await reader?.cancel();
    await vi.waitFor(async () => expect(await usageRows(org)).toMatchObject([{ output_tokens: 10, estimated: true }]));
  });

  it("charges a stream the caller stops for the text it already carried, not the most it could cost", async () => {
    const { token, messages, org } = await setup({
      answer: () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":20,"output_tokens":1}}}\n\n' +
                    'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello"}}\n\n',
                ),
              );
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        ),
    });
    const issued = ProxyToken.parse((await token("iara")).json);
    const answer = await messages(issued.token, "claude-sonnet-5-5");
    const reader = answer.body?.getReader();
    await reader?.read();
    await reader?.cancel();
    await vi.waitFor(async () =>
      expect(await usageRows(org)).toMatchObject([{ input_tokens: 20, output_tokens: 2, estimated: true }]),
    );
  });

  it("charges the most the call could cost when the provider runs past the time limit", async () => {
    const { token, messages, org } = await setup({
      answer: () => {
        throw new DOMException("The operation timed out.", "TimeoutError");
      },
    });
    const issued = ProxyToken.parse((await token("iara")).json);
    const answer = await messages(issued.token, "claude-sonnet-5-5");
    expect(answer.status).toBe(502);
    expect(await usageRows(org)).toMatchObject([{ output_tokens: 10, estimated: true }]);
  });

  it("counts every choice and every image the caller asked for on the OpenAI surface", async () => {
    const answers = [
      { id: "chatcmpl-1", choices: [{ index: 0, message: { content: "a" } }] },
      { created: 1, data: [{ b64_json: "aGk=" }, { b64_json: "aGk=" }] },
    ];
    const { org, providers } = await setup({
      answer: () => new Response(JSON.stringify(answers.shift()), { headers: { "content-type": "application/json" } }),
    });
    const openai = String(
      (
        await org.call("davi", "POST", "/admin/connections", {
          provider: "openai",
          key: companyKey,
          audience: { everyone: true },
        })
      ).json.id,
    );
    await org.call("davi", "PUT", `/admin/models/${encodeURIComponent(`model:${openai}:gpt-5.5`)}`, {
      audience: { everyone: true },
      price: { inputMicrosPerMillion: 1_000_000, outputMicrosPerMillion: 8_000_000 },
    });
    const issued = ProxyToken.parse(
      (await org.call("caio", "POST", "/engine/proxy-tokens", { engine: "chat", connectionId: openai, sessionId: "s" }))
        .json,
    );
    const post = async (path: string, body: Record<string, unknown>) => {
      const response = await org.request(`/org/v1/connections/${openai}/openai/v1${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${issued.token}`, "content-type": "application/json" },
        body: JSON.stringify({ model: "gpt-5.5", ...body }),
      });
      await response.text();
      return Math.ceil(new TextEncoder().encode(providers.sent.at(-1)?.body ?? "").length / 4);
    };
    const chatInput = await post("/chat/completions", { n: 3, max_completion_tokens: 100, messages: [] });
    const imageInput = await post("/images/generations", { n: 2, prompt: "a lighthouse", response_format: "b64_json" });
    const cost = (input: number, output: number) => Math.round((input * 1_000_000 + output * 8_000_000) / 1_000_000);
    expect(await usageRows(org)).toEqual([
      { input_tokens: chatInput, output_tokens: 300, cost_micros: cost(chatInput, 300), estimated: true },
      {
        input_tokens: imageInput,
        output_tokens: 2 * outputTokensPerImage,
        cost_micros: cost(imageInput, 2 * outputTokensPerImage),
        estimated: true,
      },
    ]);
  });
});

describe("the answer's size near the limit", () => {
  it("lowers the answer's maximum to what the limit still pays for, and refuses when not one token fits", async () => {
    const tiny = () =>
      new Response(JSON.stringify({ id: "msg_2", type: "message", usage: { input_tokens: 1, output_tokens: 1 } }), {
        headers: { "content-type": "application/json" },
      });
    const { token, org, anthropic, providers } = await setup({ answer: tiny });
    await org.call("davi", "PUT", `/admin/models/${encodeURIComponent(`model:${anthropic}:claude-sonnet-5-5`)}`, {
      audience: { everyone: true },
      price: { inputMicrosPerMillion: 1_000_000, outputMicrosPerMillion: 10_000_000 },
    });
    const setLimit = (perPersonMicros: number) =>
      org.call("davi", "PUT", "/admin/limits", { subject: { kind: "default" }, perPersonMicros, totalMicros: null });
    await setLimit(5000);
    const caio = ProxyToken.parse((await token("caio")).json);
    const ask = async (maxTokens: number) => {
      const response = await org.request(`/org/v1/connections/${anthropic}/anthropic/v1/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${caio.token}`,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: maxTokens, messages: [] }),
      });
      await response.text();
      return response.status;
    };
    const lastMaximum = () => (JSON.parse(providers.sent.at(-1)?.body ?? "{}") as { max_tokens?: number }).max_tokens;

    expect(await ask(10)).toBe(200);
    expect(lastMaximum()).toBe(10);
    expect(await ask(8000)).toBe(200);
    expect(lastMaximum()).toBe(498);

    await setLimit(27);
    const sentBefore = providers.sent.length;
    expect(await ask(10)).toBe(403);
    expect(providers.sent.length).toBe(sentBefore);
  });
});

const usedEveryToken = async (sent: Sent) => {
  const body = JSON.parse(sent.body) as { max_tokens?: number; max_completion_tokens?: number; n?: number };
  await new Promise((resolve) => setTimeout(resolve, 50));
  const output = (body.max_tokens ?? body.max_completion_tokens ?? 0) * (body.n ?? 1);
  return new Response(
    JSON.stringify({ id: "msg_6", type: "message", usage: { input_tokens: 1, output_tokens: output } }),
    { headers: { "content-type": "application/json" } },
  );
};

async function limitedSetup(
  perPersonMicros: number,
  answer: (sent: Sent) => Response | Promise<Response> = usedEveryToken,
) {
  const context = await setup({ answer });
  const { org, anthropic } = context;
  await org.call("davi", "PUT", `/admin/models/${encodeURIComponent(`model:${anthropic}:claude-sonnet-5-5`)}`, {
    audience: { everyone: true },
    price: { inputMicrosPerMillion: 1_000_000, outputMicrosPerMillion: 10_000_000 },
  });
  await org.call("davi", "PUT", "/admin/limits", {
    subject: { kind: "default" },
    perPersonMicros,
    totalMicros: null,
  });
  const openai = String(
    (
      await org.call("davi", "POST", "/admin/connections", {
        provider: "openai",
        key: companyKey,
        audience: { everyone: true },
      })
    ).json.id,
  );
  await org.call("davi", "PUT", `/admin/models/${encodeURIComponent(`model:${openai}:gpt-5.5`)}`, {
    audience: { everyone: true },
    price: { inputMicrosPerMillion: 1_000_000, outputMicrosPerMillion: 8_000_000 },
  });
  const anthropicToken = ProxyToken.parse((await context.token("caio")).json).token;
  const openAiToken = ProxyToken.parse(
    (await org.call("caio", "POST", "/engine/proxy-tokens", { engine: "chat", connectionId: openai, sessionId: "s" }))
      .json,
  ).token;
  const ask = async (maxTokens: number) => {
    const response = await org.request(`/org/v1/connections/${anthropic}/anthropic/v1/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${anthropicToken}`,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: maxTokens, messages: [] }),
    });
    await response.text();
    return response.status;
  };
  const chat = async (body: Record<string, unknown>) => {
    const response = await org.request(`/org/v1/connections/${openai}/openai/v1/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${openAiToken}`, "content-type": "application/json" },
      body: JSON.stringify({ model: "gpt-5.5", messages: [], ...body }),
    });
    await response.text();
    return response.status;
  };
  const lastSent = () => JSON.parse(context.providers.sent.at(-1)?.body ?? "{}") as Record<string, unknown>;
  const spent = async () =>
    Number(
      (await org.database.query<{ total: string | null }>("SELECT sum(cost_micros) AS total FROM org_usage")).rows[0]
        ?.total ?? 0,
    );
  const openReservations = async () =>
    Number(
      (await org.database.query<{ count: string }>("SELECT count(*) AS count FROM org_spend_reservations")).rows[0]
        ?.count,
    );
  return { ...context, ask, chat, lastSent, spent, openReservations };
}

describe("calls running at the same time near the limit", () => {
  it("share what is left of the limit instead of each spending all of it", async () => {
    const { ask, providers, spent, openReservations } = await limitedSetup(5000);
    const statuses = await Promise.all([ask(200), ask(200), ask(200)]);
    expect(statuses).toEqual([200, 200, 200]);
    const maximums = providers.sent.map((sent) => (JSON.parse(sent.body) as { max_tokens: number }).max_tokens);
    expect(maximums.filter((maximum) => maximum === 200)).toHaveLength(2);
    expect(maximums.reduce((sum, maximum) => sum + maximum, 0) * 10).toBeLessThanOrEqual(5000);
    expect(await spent()).toBeLessThanOrEqual(5000 + 3);
    expect(await openReservations()).toBe(0);
    const left = 5000 - (await spent());
    expect(await ask(200)).toBe(200);
    expect(
      (JSON.parse(providers.sent.at(-1)?.body ?? "{}") as { max_tokens: number }).max_tokens * 10,
    ).toBeLessThanOrEqual(left);
  });

  it("splits what is left between the choices the call asks for", async () => {
    const { chat, lastSent } = await limitedSetup(8000);
    expect(await chat({ n: 4, max_completion_tokens: 5000 })).toBe(200);
    expect(lastSent()).toMatchObject({ n: 4, max_completion_tokens: 250 });
  });

  it("writes a maximum into a request that names none whenever the limit pays for less than an unbounded answer", async () => {
    const capped = await limitedSetup(400_000);
    expect(await capped.chat({})).toBe(200);
    expect(capped.lastSent()).toMatchObject({ max_completion_tokens: 50_000 });

    const roomy = await limitedSetup(2_000_000);
    expect(await roomy.chat({})).toBe(200);
    expect(roomy.lastSent()).not.toHaveProperty("max_completion_tokens");
  });

  it("counts a call still running, forgets one left behind, and releases one the provider fails", async () => {
    let failing = false;
    const { ask, org, openReservations, providers, me } = await limitedSetup(5000, (sent) =>
      failing ? new Response("{}", { status: 500 }) : usedEveryToken(sent),
    );
    const caio = (await me("caio")).person.id;
    const month = monthAndDay(Date.now(), "UTC").month;
    const hold = (expiresAt: string) =>
      org.database.query(
        `INSERT INTO org_spend_reservations (person_id, month, cost_micros, created_at, expires_at)
         VALUES ($1, $2, 5000, now(), $3)`,
        [caio, month, expiresAt],
      );
    await hold("2999-01-01T00:00:00Z");
    expect(await ask(10)).toBe(403);
    await org.database.query("DELETE FROM org_spend_reservations");
    await hold("2000-01-01T00:00:00Z");
    expect(await ask(10)).toBe(200);
    expect(await openReservations()).toBe(0);

    const sentBefore = providers.sent.length;
    failing = true;
    expect(await ask(10)).toBe(500);
    expect(providers.sent.length).toBe(sentBefore + 1);
    expect(await openReservations()).toBe(0);
  });
});

describe("the OpenAI-compatible surface", () => {
  it("lists only the priced models the person may use, and always asks for usage on a streamed chat", async () => {
    const { org, providers } = await setup({
      answer: () =>
        new Response('data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2}}\n\n', {
          headers: { "content-type": "text/event-stream" },
        }),
    });
    const openai = String(
      (
        await org.call("davi", "POST", "/admin/connections", {
          provider: "openai",
          key: companyKey,
          audience: { everyone: true },
        })
      ).json.id,
    );
    await org.call("davi", "PUT", `/admin/models/${encodeURIComponent(`model:${openai}:gpt-5.5`)}`, {
      audience: { everyone: true },
      price: { inputMicrosPerMillion: 1000000, outputMicrosPerMillion: 8000000 },
    });
    const issued = ProxyToken.parse(
      (await org.call("caio", "POST", "/engine/proxy-tokens", { engine: "chat", connectionId: openai, sessionId: "s" }))
        .json,
    );
    expect(issued.baseUrl).toBe(`http://org.test/org/v1/connections/${openai}/openai/v1`);
    const models = await org.request(`/org/v1/connections/${openai}/openai/v1/models`, {
      headers: { authorization: `Bearer ${issued.token}` },
    });
    expect(((await models.json()) as { data: { id: string }[] }).data.map((model) => model.id)).toEqual(["gpt-5.5"]);
    const chat = await org.request(`/org/v1/connections/${openai}/openai/v1/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${issued.token}`, "content-type": "application/json" },
      body: JSON.stringify({ model: "gpt-5.5", stream: true, messages: [] }),
    });
    expect(chat.status).toBe(200);
    await chat.text();
    const sent = providers.sent.at(-1);
    expect(sent?.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(sent?.headers.get("authorization")).toBe(`Bearer ${companyKey}`);
    expect(JSON.parse(sent?.body ?? "{}")).toMatchObject({ stream: true, stream_options: { include_usage: true } });
    const usage = await org.database.query<{ model: string; priced: boolean; cost_micros: number }>(
      "SELECT model, priced, cost_micros::int AS cost_micros FROM org_usage",
    );
    expect(usage.rows).toEqual([{ model: "gpt-5.5", priced: true, cost_micros: 21 }]);
  });
});

describe("the AI Gateway", () => {
  const tieredHaiku = {
    id: "anthropic/claude-haiku-5.5",
    owned_by: "anthropic",
    type: "language",
    pricing: {
      input: "0.0000001",
      output: "0.0000005",
      input_tiers: [
        { cost: "0.0000001", min: 0, max: 100001 },
        { cost: "0.0000005", min: 100001 },
      ],
      output_tiers: [
        { cost: "0.0000005", min: 0, max: 100001 },
        { cost: "0.0000025", min: 100001 },
      ],
      input_cache_read: "0.00000001",
      input_cache_write: "0.000000125",
      input_cache_read_tiers: [
        { cost: "0.00000001", min: 0, max: 100001 },
        { cost: "0.00000005", min: 100001 },
      ],
      input_cache_write_tiers: [
        { cost: "0.000000125", min: 0, max: 100001 },
        { cost: "0.000000625", min: 100001 },
      ],
    },
  };

  async function gateway(
    usages: Record<string, unknown>[],
    extra: { traces?: LlmTraces; chunk?: Record<string, unknown> } = {},
  ) {
    const queue = [...usages];
    const context = await setup({
      models: [tieredHaiku],
      ...(extra.traces ? { traces: extra.traces } : {}),
      answer: () =>
        new Response(`data: ${JSON.stringify({ choices: [], usage: queue.shift(), ...extra.chunk })}\n\n`, {
          headers: { "content-type": "text/event-stream" },
        }),
    });
    const { org } = context;
    const vercel = String(
      (
        await org.call("davi", "POST", "/admin/connections", {
          provider: "vercel",
          key: companyKey,
          audience: { everyone: true },
        })
      ).json.id,
    );
    const rule = `/admin/models/${encodeURIComponent(`model:${vercel}:anthropic/claude-haiku-5.5`)}`;
    await org.call("davi", "PUT", rule, { audience: { everyone: true } });
    const issued = ProxyToken.parse(
      (await org.call("caio", "POST", "/engine/proxy-tokens", { engine: "chat", connectionId: vercel, sessionId: "s" }))
        .json,
    );
    const chat = async (body: Record<string, unknown> = {}) => {
      const answer = await org.request(`/org/v1/connections/${vercel}/openai/v1/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${issued.token}`, "content-type": "application/json" },
        body: JSON.stringify({ model: "anthropic/claude-haiku-5.5", stream: true, messages: [], ...body }),
      });
      expect(answer.status).toBe(200);
      await answer.text();
    };
    const costs = async () =>
      (
        await org.database.query<{ cost_micros: number }>(
          "SELECT cost_micros::int AS cost_micros FROM org_usage ORDER BY at, id",
        )
      ).rows.map((row) => row.cost_micros);
    return { ...context, rule, chat, costs };
  }

  it("asks the gateway to cache the prompt, unless the caller already chose", async () => {
    const { chat, providers } = await gateway([
      { prompt_tokens: 5, completion_tokens: 2 },
      { prompt_tokens: 5, completion_tokens: 2 },
    ]);
    await chat({ providerOptions: { gateway: { order: ["anthropic"] } } });
    expect(JSON.parse(providers.sent.at(-1)?.body ?? "{}")).toMatchObject({
      providerOptions: { gateway: { order: ["anthropic"], caching: "auto" } },
      stream_options: { include_usage: true },
    });
    await chat({ providerOptions: { gateway: { caching: "off" } } });
    expect(JSON.parse(providers.sent.at(-1)?.body ?? "{}")).toMatchObject({
      providerOptions: { gateway: { caching: "off" } },
    });
  });

  it("keeps a conversation on one gateway provider by naming its session, unless the caller already did", async () => {
    const { chat, providers } = await gateway([
      { prompt_tokens: 5, completion_tokens: 2 },
      { prompt_tokens: 5, completion_tokens: 2 },
      { prompt_tokens: 5, completion_tokens: 2 },
    ]);
    const gatewayOptions = () => JSON.parse(providers.sent.at(-1)?.body ?? "{}").providerOptions.gateway;
    await chat();
    expect(gatewayOptions()).toEqual({ caching: "auto", sessionId: "s" });
    await chat({ providerOptions: { gateway: { sessionId: "mine" } } });
    expect(gatewayOptions()).toEqual({ caching: "auto", sessionId: "mine" });
    await chat({ session_id: "theirs" });
    expect(gatewayOptions()).toEqual({ caching: "auto" });
  });

  it("traces which provider behind the gateway served the call", async () => {
    const traces = recordedTraces();
    const { chat } = await gateway([{ prompt_tokens: 5, completion_tokens: 2 }], {
      traces,
      chunk: { provider_metadata: { gateway: { routing: { finalProvider: "bedrock" } } } },
    });
    await chat();
    expect(traces.calls.at(-1)).toMatchObject({ servedBy: "bedrock" });
  });

  it("charges cached tokens at the cache price and each call at the tier its prompt falls in", async () => {
    const { chat, costs } = await gateway([
      { prompt_tokens: 1000, completion_tokens: 100 },
      { prompt_tokens: 150_000, completion_tokens: 1000, prompt_tokens_details: { cached_tokens: 140_000 } },
      { prompt_tokens: 1000, completion_tokens: 0, cache_creation_input_tokens: 900 },
    ]);
    await chat();
    await chat();
    await chat();
    expect(await costs()).toEqual([150, 14_500, 123]);
  });

  it("charges a price the admin changed flat, cached tokens included", async () => {
    const { chat, costs, org, rule } = await gateway([
      { prompt_tokens: 150_000, completion_tokens: 1000, prompt_tokens_details: { cached_tokens: 140_000 } },
    ]);
    await org.call("davi", "PUT", rule, {
      price: { inputMicrosPerMillion: 1_000_000, outputMicrosPerMillion: 1_000_000 },
    });
    await chat();
    expect(await costs()).toEqual([151_000]);
  });
});
