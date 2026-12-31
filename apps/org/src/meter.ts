import { z } from "zod";
import type { MeteredUsage } from "./usage.ts";

export type Family = "anthropic" | "openai";

const Count = z.number().int().nonnegative().optional().catch(undefined);

const AnthropicUsage = z.object({
  input_tokens: Count,
  output_tokens: Count,
  cache_read_input_tokens: Count,
  cache_creation_input_tokens: Count,
});

const OpenAiUsage = z.object({
  prompt_tokens: Count,
  completion_tokens: Count,
  input_tokens: Count,
  output_tokens: Count,
  cache_creation_input_tokens: Count,
  prompt_tokens_details: z.object({ cached_tokens: Count }).optional().catch(undefined),
  input_tokens_details: z.object({ cached_tokens: Count }).optional().catch(undefined),
});

const empty = (): MeteredUsage => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function anthropicInto(target: MeteredUsage, raw: unknown): boolean {
  const parsed = AnthropicUsage.safeParse(raw);
  if (!parsed.success) return false;
  const usage = parsed.data;
  if (usage.input_tokens === undefined && usage.output_tokens === undefined) return false;
  if (usage.input_tokens !== undefined) target.inputTokens = usage.input_tokens;
  if (usage.output_tokens !== undefined) target.outputTokens = usage.output_tokens;
  if (usage.cache_read_input_tokens !== undefined) target.cacheReadTokens = usage.cache_read_input_tokens;
  if (usage.cache_creation_input_tokens !== undefined) target.cacheWriteTokens = usage.cache_creation_input_tokens;
  return true;
}

function openAiInto(target: MeteredUsage, raw: unknown): boolean {
  const parsed = OpenAiUsage.safeParse(raw);
  if (!parsed.success) return false;
  const usage = parsed.data;
  const input = usage.prompt_tokens ?? usage.input_tokens;
  const output = usage.completion_tokens ?? usage.output_tokens;
  if (input === undefined && output === undefined) return false;
  const cached = usage.prompt_tokens_details?.cached_tokens ?? usage.input_tokens_details?.cached_tokens ?? 0;
  const written = Math.min(usage.cache_creation_input_tokens ?? 0, Math.max(0, (input ?? 0) - cached));
  target.inputTokens = Math.max(0, (input ?? 0) - cached - written);
  target.cacheReadTokens = cached;
  target.cacheWriteTokens = written;
  target.outputTokens = output ?? 0;
  return true;
}

export function usageFromEvent(family: Family, value: unknown, target: MeteredUsage): boolean {
  const event = record(value);
  if (!event) return false;
  if (family === "anthropic") {
    const message = record(event.message);
    if (message?.usage) return anthropicInto(target, message.usage);
    if (event.usage) return anthropicInto(target, event.usage);
    return false;
  }
  const response = record(event.response);
  if (response?.usage) return openAiInto(target, response.usage);
  if (event.usage) return openAiInto(target, event.usage);
  return false;
}

const maxUsageChars = 64 * 1024;
const maxKeyChars = 64;
const stringStop = /["\\]/g;

function decodedKey(raw: string): string | null {
  try {
    const key: unknown = JSON.parse(`"${raw}"`);
    return typeof key === "string" ? key : null;
  } catch {
    return null;
  }
}

class TopLevelUsage {
  private depth = 0;
  private started = false;
  private ended = false;
  private inString = false;
  private escaped = false;
  private expectingKey = false;
  private readingKey = false;
  private key = "";
  private keyRead: string | null = null;
  private awaitingValue = false;
  private capture: string | null = null;
  value: string | null = null;

  push(text: string): void {
    for (let index = 0; index < text.length && !this.ended; index++) {
      if (this.inString && !this.escaped && !this.readingKey && this.capture === null) {
        stringStop.lastIndex = index;
        const stop = stringStop.exec(text);
        if (!stop) return;
        index = stop.index;
      }
      this.step(text.charAt(index));
    }
  }

  private keep(char: string): void {
    if (this.capture === null) return;
    this.capture = this.capture.length < maxUsageChars ? this.capture + char : null;
  }

  private stringStep(char: string): void {
    this.keep(char);
    if (this.escaped) this.escaped = false;
    else if (char === "\\") this.escaped = true;
    else if (char === '"') {
      this.inString = false;
      if (this.readingKey) {
        this.readingKey = false;
        this.keyRead = this.key.length <= maxKeyChars ? decodedKey(this.key) : null;
      }
      return;
    }
    if (this.readingKey && this.key.length <= maxKeyChars) this.key += char;
  }

  private step(char: string): void {
    if (this.inString) {
      this.stringStep(char);
      return;
    }
    if (char === " " || char === "\n" || char === "\r" || char === "\t") {
      this.keep(char);
      return;
    }
    if (!this.started) {
      this.started = true;
      this.ended = char !== "{";
      this.depth = 1;
      this.expectingKey = true;
      return;
    }
    if (this.awaitingValue) {
      this.awaitingValue = false;
      if (char === "{" && this.depth === 1) this.capture = "";
    }
    this.keep(char);
    if (char === '"') {
      this.inString = true;
      if (this.depth === 1 && this.expectingKey) {
        this.expectingKey = false;
        this.readingKey = true;
        this.key = "";
      }
    } else if (char === "{" || char === "[") {
      this.depth += 1;
    } else if (char === "}" || char === "]") {
      this.depth -= 1;
      if (this.depth === 1 && this.capture !== null) {
        this.value = this.capture;
        this.capture = null;
      }
      this.ended = this.depth <= 0;
    } else if (this.depth === 1 && char === ":") {
      this.awaitingValue = this.keyRead === "usage";
      this.keyRead = null;
    } else if (this.depth === 1 && char === ",") {
      this.expectingKey = true;
    }
  }
}

const streamedTextKeys = new Set([
  "content",
  "text",
  "delta",
  "partial_json",
  "thinking",
  "arguments",
  "refusal",
  "reasoning",
  "reasoning_content",
  "summary",
]);
const maxStreamedTextDepth = 8;
const charactersPerStreamedToken = 3;

export function streamedTextLength(value: unknown, depth = 0): number {
  if (depth > maxStreamedTextDepth) return 0;
  if (Array.isArray(value)) return value.reduce<number>((sum, item) => sum + streamedTextLength(item, depth + 1), 0);
  const object = record(value);
  if (!object) return 0;
  let total = 0;
  for (const [key, field] of Object.entries(object)) {
    if (typeof field === "string") {
      if (streamedTextKeys.has(key)) total += field.length;
    } else {
      total += streamedTextLength(field, depth + 1);
    }
  }
  return total;
}

export function gatewayProviderOf(event: unknown): string | null {
  const routing = record(record(record(record(event)?.provider_metadata)?.gateway)?.routing);
  const provider = routing?.finalProvider;
  return typeof provider === "string" && provider.length > 0 && provider.length <= 64 ? provider : null;
}

export class UsageMeter {
  private readonly family: Family;
  readonly streaming: boolean;
  private readonly json: boolean;
  private readonly decoder = new TextDecoder();
  private readonly usage = empty();
  private readonly whole = new TopLevelUsage();
  private found = false;
  private pending = "";
  private streamedCharacters = 0;
  private finalProvider: string | null = null;

  constructor(family: Family, contentType: string | null) {
    this.family = family;
    this.streaming = (contentType ?? "").includes("text/event-stream");
    this.json = !this.streaming && (contentType ?? "").includes("json");
  }

  push(chunk: Uint8Array): void {
    const text = this.decoder.decode(chunk, { stream: true });
    if (!this.streaming) {
      if (this.json) this.whole.push(text);
      return;
    }
    this.pending += text;
    const lines = this.pending.split("\n");
    this.pending = lines.pop() ?? "";
    for (const line of lines) this.line(line);
  }

  finish(): MeteredUsage | null {
    const rest = this.decoder.decode();
    if (this.streaming) {
      this.pending += rest;
      if (this.pending) this.line(this.pending);
      this.pending = "";
    } else if (this.json) {
      this.whole.push(rest);
      if (this.whole.value !== null) {
        try {
          const usage: unknown = JSON.parse(this.whole.value);
          this.found = usageFromEvent(this.family, { usage }, this.usage) || this.found;
        } catch {
          return null;
        }
      }
    }
    return this.found ? this.usage : null;
  }

  private line(raw: string): void {
    const line = raw.trim();
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    try {
      const event: unknown = JSON.parse(data);
      this.streamedCharacters += streamedTextLength(event);
      this.finalProvider = gatewayProviderOf(event) ?? this.finalProvider;
      this.found = usageFromEvent(this.family, event, this.usage) || this.found;
    } catch {
      return;
    }
  }

  servedBy(): string | null {
    return this.finalProvider;
  }

  streamedOutputTokens(): number {
    return Math.ceil(this.streamedCharacters / charactersPerStreamedToken);
  }
}

export const outputTokensWhenUnbounded = 128_000;
export const outputTokensPerImage = 8_192;
const maxEstimatedChoices = 1_000;
const maxEstimatedOutputTokens = 1_000_000;

function positiveWhole(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.floor(value) : null;
}

function largest(...values: (number | null)[]): number | null {
  const named = values.filter((value): value is number => value !== null);
  return named.length > 0 ? Math.max(...named) : null;
}

function namedMaximum(suffix: string, body: Record<string, unknown>): number | null {
  if (suffix === "/v1/messages") return positiveWhole(body.max_tokens);
  if (suffix === "/v1/responses") return positiveWhole(body.max_output_tokens);
  if (suffix === "/v1/chat/completions") {
    return largest(positiveWhole(body.max_completion_tokens), positiveWhole(body.max_tokens));
  }
  return null;
}

export function worstCaseUsage(suffix: string, json: unknown, requestBytes: number): MeteredUsage {
  const body = record(json) ?? {};
  const choices = Math.min(positiveWhole(body.n) ?? 1, maxEstimatedChoices);
  const perChoice =
    suffix === "/v1/images/generations"
      ? outputTokensPerImage
      : (namedMaximum(suffix, body) ?? outputTokensWhenUnbounded);
  return {
    inputTokens: Math.ceil(Math.max(0, requestBytes) / 4),
    outputTokens: choices * Math.min(perChoice, maxEstimatedOutputTokens),
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
}

export type ChargedUsage = { usage: MeteredUsage; estimated: boolean };

export function chargedUsage(input: {
  usage: MeteredUsage | null;
  cutShort: boolean;
  streaming: boolean;
  streamedOutputTokens: number;
  worstCase: MeteredUsage;
}): ChargedUsage {
  if (!input.cutShort) {
    return input.usage ? { usage: input.usage, estimated: false } : { usage: input.worstCase, estimated: true };
  }
  if (!input.streaming) return { usage: input.worstCase, estimated: true };
  const reported = input.usage?.outputTokens ?? 0;
  const streamed = Math.min(input.streamedOutputTokens, input.worstCase.outputTokens);
  if (input.usage && reported >= streamed) return { usage: input.usage, estimated: false };
  return {
    usage: {
      inputTokens: input.usage?.inputTokens ?? input.worstCase.inputTokens,
      outputTokens: Math.max(reported, streamed),
      cacheReadTokens: input.usage?.cacheReadTokens ?? 0,
      cacheWriteTokens: input.usage?.cacheWriteTokens ?? 0,
    },
    estimated: true,
  };
}

export function meteredStream(
  body: ReadableStream<Uint8Array>,
  meter: UsageMeter,
  done: (usage: MeteredUsage | null, cutShort: boolean) => Promise<void>,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let settled = false;
  let stopped = false;
  const settle = async (cutShort: boolean) => {
    if (settled) return;
    settled = true;
    await done(meter.finish(), cutShort).catch(() => undefined);
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await reader.read();
        if (next.done) {
          await settle(stopped);
          controller.close();
          return;
        }
        meter.push(next.value);
        controller.enqueue(next.value);
      } catch (error) {
        await settle(true);
        controller.error(error);
      }
    },
    async cancel(reason) {
      stopped = true;
      await reader.cancel(reason).catch(() => undefined);
      await settle(true);
    },
  });
}
