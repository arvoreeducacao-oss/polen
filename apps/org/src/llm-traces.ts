import { createHash, randomBytes } from "node:crypto";
import type { CompanyCodeAgent, CompanyModelSource } from "@polen/shared";
import type { MeteredUsage } from "./usage.ts";

export type ModelCallOutcome = "ok" | "cut_short" | "failed";

export type ModelCallTrace = {
  userEmail: string;
  engine: string;
  connectionId: string;
  provider: string;
  route: string;
  model: string;
  startedAt: number;
  endedAt: number;
  usage: MeteredUsage | null;
  costMicros: number | null;
  estimated: boolean;
  outcome: ModelCallOutcome;
  failure: string | null;
  servedBy?: string | null;
};

export type ChatMessageTrace = {
  id: string;
  role: "user" | "assistant";
  at: string;
  toolKinds: readonly string[];
  files: number;
  model: { label: string; source: CompanyModelSource } | null;
  costMicros: number | null;
};

export type ChatTrace = {
  chatId: string;
  userEmail: string;
  engine: CompanyCodeAgent;
  device: string;
  messages: readonly ChatMessageTrace[];
};

export interface LlmTraces {
  modelCall(call: ModelCallTrace): void;
  chat(chat: ChatTrace): void;
}

type AttributeValue = string | number | boolean | readonly string[];

type OtlpAttribute = { key: string; value: Record<string, unknown> };

export type OtlpSpan = {
  traceId: string;
  spanId: string;
  name: string;
  kind: 1;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: OtlpAttribute[];
  status: { code: 0 | 2; message?: string };
};

export type SpanIds = { traceId: string; spanId: string };

export type LangfuseOptions = {
  url: string;
  publicKey: string;
  secretKey: string;
  fetch?: typeof fetch;
  flushEveryMs?: number;
  batchSize?: number;
  maxQueued?: number;
  timeoutMs?: number;
  warn?: (line: string) => void;
};

const serviceName = "polen-org";
const levels: Record<ModelCallOutcome, string> = { ok: "DEFAULT", cut_short: "WARNING", failed: "ERROR" };

function attributeValue(value: AttributeValue): Record<string, unknown> {
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number") return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  if (typeof value === "string") return { stringValue: value };
  return { arrayValue: { values: value.map((item) => ({ stringValue: item })) } };
}

function attributes(fields: Record<string, AttributeValue | null | undefined>): OtlpAttribute[] {
  return Object.entries(fields).flatMap(([key, value]) =>
    value === null || value === undefined ? [] : [{ key, value: attributeValue(value) }],
  );
}

function nanos(milliseconds: number): string {
  return (BigInt(Math.round(milliseconds)) * 1_000_000n).toString();
}

function dollars(micros: number): number {
  return micros / 1_000_000;
}

function hexOf(seed: string, length: number): string {
  return createHash("sha256").update(seed).digest("hex").slice(0, length);
}

export function randomSpanIds(): SpanIds {
  return { traceId: randomBytes(16).toString("hex"), spanId: randomBytes(8).toString("hex") };
}

export function chatTraceId(chatId: string): string {
  return hexOf(`chat:${chatId}`, 32);
}

export function chatSpanIds(chatId: string, messageId: string): SpanIds {
  return { traceId: chatTraceId(chatId), spanId: hexOf(`message:${chatId}:${messageId}`, 16) };
}

function usageDetails(usage: MeteredUsage): string {
  return JSON.stringify({
    input: usage.inputTokens,
    output: usage.outputTokens,
    cache_read_input_tokens: usage.cacheReadTokens,
    cache_creation_input_tokens: usage.cacheWriteTokens,
  });
}

export function modelCallSpan(call: ModelCallTrace, ids: SpanIds): OtlpSpan {
  return {
    ...ids,
    name: call.route,
    kind: 1,
    startTimeUnixNano: nanos(call.startedAt),
    endTimeUnixNano: nanos(call.endedAt),
    attributes: attributes({
      "langfuse.observation.type": "generation",
      "langfuse.trace.name": "company key call",
      "langfuse.user.id": call.userEmail,
      "langfuse.trace.tags": ["company-key", call.engine],
      "langfuse.observation.model.name": call.model,
      "langfuse.observation.level": levels[call.outcome],
      "langfuse.observation.status_message": call.failure,
      "langfuse.observation.usage_details": call.usage ? usageDetails(call.usage) : null,
      "langfuse.observation.cost_details":
        call.costMicros !== null ? JSON.stringify({ total: dollars(call.costMicros) }) : null,
      "langfuse.observation.metadata.engine": call.engine,
      "langfuse.observation.metadata.provider": call.provider,
      "langfuse.observation.metadata.connection_id": call.connectionId,
      "langfuse.observation.metadata.estimated": call.estimated,
      "langfuse.observation.metadata.served_by": call.servedBy,
    }),
    status: call.outcome === "failed" ? { code: 2, message: call.failure ?? "failed" } : { code: 0 },
  };
}

export function chatSpans(chat: ChatTrace): OtlpSpan[] {
  return chat.messages.map((message) => {
    const at = nanos(Date.parse(message.at));
    const assistant = message.role === "assistant";
    const meteredByProxy = message.model?.source === "company";
    return {
      ...chatSpanIds(chat.chatId, message.id),
      name: assistant ? "assistant message" : "person message",
      kind: 1,
      startTimeUnixNano: at,
      endTimeUnixNano: at,
      attributes: attributes({
        "langfuse.observation.type": assistant ? "generation" : "event",
        "langfuse.trace.name": "chat",
        "langfuse.user.id": chat.userEmail,
        "langfuse.trace.tags": ["chat", chat.engine],
        "langfuse.trace.metadata.engine": chat.engine,
        "langfuse.trace.metadata.device": chat.device,
        "langfuse.observation.model.name": assistant ? message.model?.label : null,
        "langfuse.observation.cost_details":
          assistant && message.costMicros !== null && !meteredByProxy
            ? JSON.stringify({ total: dollars(message.costMicros) })
            : null,
        "langfuse.observation.metadata.source": message.model?.source,
        "langfuse.observation.metadata.tools": message.toolKinds.length,
        "langfuse.observation.metadata.tool_kinds": [...new Set(message.toolKinds)],
        "langfuse.observation.metadata.files": message.files,
      }),
      status: { code: 0 },
    };
  });
}

export function otlpBody(spans: readonly OtlpSpan[]): unknown {
  return {
    resourceSpans: [
      {
        resource: { attributes: attributes({ "service.name": serviceName }) },
        scopeSpans: [{ scope: { name: serviceName }, spans }],
      },
    ],
  };
}

export class LangfuseTraces implements LlmTraces {
  private readonly endpoint: string;
  private readonly authorization: string;
  private readonly fetchImpl: typeof fetch;
  private readonly flushEveryMs: number;
  private readonly batchSize: number;
  private readonly maxQueued: number;
  private readonly timeoutMs: number;
  private readonly warn: (line: string) => void;
  private queue: OtlpSpan[] = [];
  private dropped = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private sending: Promise<void> = Promise.resolve();

  constructor(options: LangfuseOptions) {
    this.endpoint = `${new URL(options.url).origin}/api/public/otel/v1/traces`;
    this.authorization = `Basic ${Buffer.from(`${options.publicKey}:${options.secretKey}`).toString("base64")}`;
    this.fetchImpl = options.fetch ?? fetch;
    this.flushEveryMs = options.flushEveryMs ?? 5_000;
    this.batchSize = options.batchSize ?? 100;
    this.maxQueued = options.maxQueued ?? 10_000;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.warn = options.warn ?? ((line) => process.stderr.write(`${line}\n`));
  }

  modelCall(call: ModelCallTrace): void {
    this.push([modelCallSpan(call, randomSpanIds())]);
  }

  chat(chat: ChatTrace): void {
    this.push(chatSpans(chat));
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flush(), this.flushEveryMs);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.flush();
  }

  flush(): Promise<void> {
    this.sending = this.sending.then(() => this.sendAll());
    return this.sending;
  }

  private push(spans: OtlpSpan[]): void {
    if (spans.length === 0) return;
    this.queue.push(...spans);
    const excess = this.queue.length - this.maxQueued;
    if (excess > 0) {
      this.queue.splice(0, excess);
      this.dropped += excess;
    }
    if (this.queue.length >= this.batchSize) void this.flush();
  }

  private async sendAll(): Promise<void> {
    if (this.dropped > 0) {
      this.warn(`polen-org: Langfuse dropped ${this.dropped} spans because the queue was full`);
      this.dropped = 0;
    }
    while (this.queue.length > 0) {
      const batch = this.queue.splice(0, this.batchSize);
      await this.send(batch);
    }
  }

  private async send(batch: OtlpSpan[]): Promise<void> {
    try {
      const response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: this.authorization },
        body: JSON.stringify(otlpBody(batch)),
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      await response.body?.cancel().catch(() => undefined);
      if (!response.ok) {
        this.warn(`polen-org: Langfuse refused ${batch.length} spans with status ${response.status}`);
      }
    } catch {
      this.warn(`polen-org: Langfuse did not answer; ${batch.length} spans were dropped`);
    }
  }
}
