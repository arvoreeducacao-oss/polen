import { describe, expect, it } from "vitest";
import {
  LangfuseTraces,
  chatSpanIds,
  chatSpans,
  modelCallSpan,
  otlpBody,
  randomSpanIds,
  type ChatTrace,
  type ModelCallTrace,
  type OtlpSpan,
} from "./llm-traces.ts";

const publicKey = "pk-lf-northwind";
const secretKey = ["sk", "lf", "northwind"].join("-");
const at = Date.parse("2026-11-30T12:00:00.000Z");
const ids = { traceId: "a".repeat(32), spanId: "b".repeat(16) };

const call: ModelCallTrace = {
  userEmail: "iara@northwind.example.com",
  engine: "chat",
  connectionId: "connection-1",
  provider: "anthropic",
  route: "/v1/messages",
  model: "claude-sonnet-5-5",
  startedAt: at,
  endedAt: at + 1_500,
  usage: { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 200, cacheWriteTokens: 0 },
  costMicros: 7000,
  estimated: false,
  outcome: "ok",
  failure: null,
};

const chat: ChatTrace = {
  chatId: "chat-row-1",
  userEmail: "caio@northwind.example.com",
  engine: "moss",
  device: "desktop",
  messages: [
    {
      id: "m1",
      role: "user",
      at: "2026-11-30T12:00:00.000Z",
      toolKinds: [],
      files: 1,
      model: null,
      costMicros: null,
    },
    {
      id: "m2",
      role: "assistant",
      at: "2026-11-30T12:00:05.000Z",
      toolKinds: ["drive_search", "drive_read", "drive_search"],
      files: 0,
      model: { label: "Sonnet 5.5", source: "plan" },
      costMicros: 12000,
    },
    {
      id: "m3",
      role: "assistant",
      at: "2026-11-30T12:00:09.000Z",
      toolKinds: [],
      files: 0,
      model: { label: "Opus 5.5", source: "company" },
      costMicros: 30000,
    },
  ],
};

function attributesOf(span: OtlpSpan | undefined): Record<string, unknown> {
  return Object.fromEntries(
    (span?.attributes ?? []).map(({ key, value }) => {
      if ("stringValue" in value) return [key, value.stringValue];
      if ("intValue" in value) return [key, Number(value.intValue)];
      if ("arrayValue" in value) {
        const values = (value.arrayValue as { values: { stringValue: string }[] }).values;
        return [key, values.map((item) => item.stringValue)];
      }
      return [key, Object.values(value)[0]];
    }),
  );
}

describe("what goes to Langfuse", () => {
  it("turns a company key call into one generation span with tokens, cost, time and who made it", () => {
    const span = modelCallSpan(call, ids);
    expect(span).toMatchObject({
      traceId: ids.traceId,
      spanId: ids.spanId,
      name: "/v1/messages",
      startTimeUnixNano: String(BigInt(at) * 1_000_000n),
      endTimeUnixNano: String(BigInt(at + 1_500) * 1_000_000n),
      status: { code: 0 },
    });
    expect(attributesOf(span)).toEqual({
      "langfuse.observation.type": "generation",
      "langfuse.trace.name": "company key call",
      "langfuse.user.id": "iara@northwind.example.com",
      "langfuse.trace.tags": ["company-key", "chat"],
      "langfuse.observation.model.name": "claude-sonnet-5-5",
      "langfuse.observation.level": "DEFAULT",
      "langfuse.observation.usage_details":
        '{"input":1000,"output":500,"cache_read_input_tokens":200,"cache_creation_input_tokens":0}',
      "langfuse.observation.cost_details": '{"total":0.007}',
      "langfuse.observation.metadata.engine": "chat",
      "langfuse.observation.metadata.provider": "anthropic",
      "langfuse.observation.metadata.connection_id": "connection-1",
      "langfuse.observation.metadata.estimated": false,
    });
  });

  it("marks a failed call as an error with the reason and no usage, and a stopped stream as a warning", () => {
    const failed = modelCallSpan(
      { ...call, usage: null, costMicros: null, outcome: "failed", failure: "The provider answered 529" },
      ids,
    );
    expect(failed.status).toEqual({ code: 2, message: "The provider answered 529" });
    expect(attributesOf(failed)).toMatchObject({
      "langfuse.observation.level": "ERROR",
      "langfuse.observation.status_message": "The provider answered 529",
    });
    expect(attributesOf(failed)).not.toHaveProperty("langfuse.observation.usage_details");
    expect(attributesOf(failed)).not.toHaveProperty("langfuse.observation.cost_details");
    expect(attributesOf(modelCallSpan({ ...call, outcome: "cut_short" }, ids))).toMatchObject({
      "langfuse.observation.level": "WARNING",
    });
  });

  it("puts every message of a chat in one trace keyed by the chat, without its text, and leaves company key cost to the proxy", () => {
    const spans = chatSpans(chat);
    expect(spans.map((span) => [span.spanId, span.name])).toEqual([
      [chatSpanIds("chat-row-1", "m1").spanId, "person message"],
      [chatSpanIds("chat-row-1", "m2").spanId, "assistant message"],
      [chatSpanIds("chat-row-1", "m3").spanId, "assistant message"],
    ]);
    expect(new Set(spans.map((span) => span.traceId))).toEqual(new Set([chatSpanIds("chat-row-1", "m1").traceId]));
    expect(spans[0]?.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(spans[0]?.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(chatSpanIds("chat-row-2", "m1").traceId).not.toBe(spans[0]?.traceId);
    expect(spans[1]?.startTimeUnixNano).toBe(String(BigInt(Date.parse("2026-11-30T12:00:05.000Z")) * 1_000_000n));
    expect(attributesOf(spans[0])).toMatchObject({
      "langfuse.observation.type": "event",
      "langfuse.trace.name": "chat",
      "langfuse.user.id": "caio@northwind.example.com",
      "langfuse.trace.tags": ["chat", "moss"],
      "langfuse.trace.metadata.device": "desktop",
      "langfuse.observation.metadata.files": 1,
    });
    expect(attributesOf(spans[1])).toMatchObject({
      "langfuse.observation.type": "generation",
      "langfuse.observation.model.name": "Sonnet 5.5",
      "langfuse.observation.cost_details": '{"total":0.012}',
      "langfuse.observation.metadata.source": "plan",
      "langfuse.observation.metadata.tools": 3,
      "langfuse.observation.metadata.tool_kinds": ["drive_search", "drive_read"],
    });
    expect(attributesOf(spans[2])).toMatchObject({ "langfuse.observation.model.name": "Opus 5.5" });
    expect(attributesOf(spans[2])).not.toHaveProperty("langfuse.observation.cost_details");
    expect(JSON.stringify(spans)).not.toMatch(/text|title|"input|"output/);
  });

  it("makes ids Langfuse takes as OpenTelemetry ids", () => {
    const random = randomSpanIds();
    expect(random.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(random.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(randomSpanIds().traceId).not.toBe(random.traceId);
  });
});

type Posted = { url: string; headers: Headers; spans: OtlpSpan[] };

function fakeLangfuse(answer: () => Response | Promise<Response> = () => new Response("{}", { status: 200 })) {
  const posted: Posted[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as {
      resourceSpans: { scopeSpans: { spans: OtlpSpan[] }[] }[];
    };
    posted.push({
      url: String(input),
      headers: new Headers(init?.headers),
      spans: body.resourceSpans.flatMap((resource) => resource.scopeSpans.flatMap((scope) => scope.spans)),
    });
    return answer();
  }) as typeof fetch;
  return { posted, fetchImpl };
}

describe("sending to Langfuse", () => {
  it("posts batches to the OpenTelemetry endpoint with the key pair, and sends what is left on stop", async () => {
    const langfuse = fakeLangfuse();
    const warnings: string[] = [];
    const traces = new LangfuseTraces({
      url: "https://traces.northwind.example.com/ignored",
      publicKey,
      secretKey,
      fetch: langfuse.fetchImpl,
      batchSize: 2,
      warn: (line) => warnings.push(line),
    });
    traces.modelCall(call);
    expect(langfuse.posted).toHaveLength(0);
    traces.modelCall(call);
    await traces.flush();
    expect(langfuse.posted.map((post) => post.spans.length)).toEqual([2]);
    const first = langfuse.posted[0];
    expect(first?.url).toBe("https://traces.northwind.example.com/api/public/otel/v1/traces");
    expect(first?.headers.get("content-type")).toBe("application/json");
    expect(first?.headers.get("authorization")).toBe(
      `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString("base64")}`,
    );
    traces.chat({ ...chat, messages: chat.messages.slice(0, 1) });
    traces.chat({ ...chat, messages: [] });
    await traces.stop();
    expect(langfuse.posted.map((post) => post.spans.length)).toEqual([2, 1]);
    expect(warnings).toEqual([]);
  });

  it("names the service on every batch", () => {
    expect(otlpBody([])).toEqual({
      resourceSpans: [
        {
          resource: { attributes: [{ key: "service.name", value: { stringValue: "polen-org" } }] },
          scopeSpans: [{ scope: { name: "polen-org" }, spans: [] }],
        },
      ],
    });
  });

  it("drops what Langfuse refuses or cannot take, says so, and never logs the key", async () => {
    const warnings: string[] = [];
    const down = new LangfuseTraces({
      url: "https://traces.northwind.example.com",
      publicKey,
      secretKey,
      fetch: (async () => {
        throw new Error("connect ECONNREFUSED");
      }) as typeof fetch,
      warn: (line) => warnings.push(line),
    });
    down.modelCall(call);
    await down.flush();
    const refused = new LangfuseTraces({
      url: "https://traces.northwind.example.com",
      publicKey,
      secretKey,
      fetch: fakeLangfuse(() => new Response("{}", { status: 401 })).fetchImpl,
      warn: (line) => warnings.push(line),
    });
    refused.modelCall(call);
    await refused.flush();
    await refused.flush();
    expect(warnings).toEqual([
      "polen-org: Langfuse did not answer; 1 spans were dropped",
      "polen-org: Langfuse refused 1 spans with status 401",
    ]);
    expect(warnings.join("\n")).not.toContain(secretKey);
  });

  it("keeps the queue bounded when Langfuse falls behind", async () => {
    const langfuse = fakeLangfuse();
    const warnings: string[] = [];
    const traces = new LangfuseTraces({
      url: "https://traces.northwind.example.com",
      publicKey,
      secretKey,
      fetch: langfuse.fetchImpl,
      batchSize: 100,
      maxQueued: 4,
      warn: (line) => warnings.push(line),
    });
    for (let index = 0; index < 7; index += 1) traces.modelCall(call);
    await traces.flush();
    expect(langfuse.posted.map((post) => post.spans.length)).toEqual([4]);
    expect(warnings).toEqual(["polen-org: Langfuse dropped 3 spans because the queue was full"]);
  });
});
