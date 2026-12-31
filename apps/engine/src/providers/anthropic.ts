import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaContentBlock,
  BetaContentBlockParam,
  BetaImageBlockParam,
  BetaMessageParam,
  BetaToolUnion,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { knownModel, listPrice, type ToolImage } from "@polen/shared";
import {
  ProviderError,
  companyLimitReached,
  requestTooLarge,
  type CheckResult,
  type DiscoveredModel,
  type ProviderAdapter,
  type ProviderEvent,
  type ProviderRequest,
  type ProviderRound,
  type ProviderUserBlock,
} from "./types.ts";
import type { OutboundFetch } from "../net/outbound-fetch.ts";

const ephemeral = { type: "ephemeral" } as const;
const uncacheableBlocks = new Set(["thinking", "redacted_thinking"]);
const modelsWithDefaultFallbacks = new Set(["claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5"]);
const modelsWithDynamicWebSearch = /^claude-(fable|mythos|opus-5|opus-4-[678]|sonnet-5|sonnet-4-6|haiku-5)/;

export class AnthropicAdapter implements ProviderAdapter {
  readonly runsOwnTools = false;
  readonly placesTurnContext = true;
  private readonly client: Anthropic;

  constructor(options: { apiKey: string; baseUrl?: string | null; outbound?: OutboundFetch }) {
    this.client = new Anthropic({
      apiKey: options.apiKey,
      baseURL: options.baseUrl ?? undefined,
      maxRetries: 2,
      ...(options.outbound ? { fetch: options.outbound } : {}),
    });
  }

  async *stream(request: ProviderRequest): AsyncGenerator<ProviderEvent> {
    const tools: BetaToolUnion[] = request.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: { type: "object", ...tool.inputSchema },
      eager_input_streaming: true,
    }));
    if (request.webSearch) {
      tools.push(
        modelsWithDynamicWebSearch.test(request.modelId)
          ? { type: "web_search_20260209", name: "web_search" }
          : { type: "web_search_20250305", name: "web_search" },
      );
    }
    const useFallbacks = modelsWithDefaultFallbacks.has(request.modelId);
    const messages = toAnthropicMessages(request);
    const contextInSystem = Boolean(request.context?.trim()) && messages.at(-1)?.role !== "user";
    const stream = this.client.beta.messages.stream(
      {
        model: request.modelId,
        max_tokens: 64000,
        system: [
          { type: "text", text: request.system, cache_control: ephemeral },
          ...(contextInSystem && request.context ? [{ type: "text" as const, text: request.context }] : []),
        ],
        messages,
        ...(tools.length > 0 ? { tools } : {}),
        ...(request.supportsEffort
          ? {
              thinking: { type: "adaptive", display: "summarized" },
              ...(request.effort ? { output_config: { effort: request.effort } } : {}),
            }
          : {}),
        ...(useFallbacks ? { fallbacks: "default", betas: ["server-side-fallback-2026-07-01"] } : {}),
      },
      { signal: request.signal },
    );

    const searchQueries = new Map<number, { id: string; json: string }>();
    const toolInputs = new Map<number, { id: string; name: string }>();
    try {
      for await (const event of stream) {
        if (event.type === "content_block_start") {
          const block = event.content_block;
          if (block.type === "tool_use") {
            toolInputs.set(event.index, { id: block.id, name: block.name });
          } else if (block.type === "server_tool_use") {
            searchQueries.set(event.index, { id: block.id, json: "" });
            yield {
              type: "activity",
              id: block.id,
              name: block.name,
              title: null,
              input: block.input,
              status: "running",
              output: null,
            };
          } else if (block.type === "web_search_tool_result") {
            const results = Array.isArray(block.content) ? block.content : [];
            for (const result of results) {
              if (result.type === "web_search_result") yield { type: "source", url: result.url, title: result.title };
            }
            yield {
              type: "activity",
              id: block.tool_use_id,
              name: "web_search",
              title: null,
              input: null,
              status: Array.isArray(block.content) ? "done" : "error",
              output: Array.isArray(block.content) ? String(results.length) : null,
            };
          }
        } else if (event.type === "content_block_delta") {
          const delta = event.delta;
          if (delta.type === "text_delta") yield { type: "text", text: delta.text };
          else if (delta.type === "thinking_delta") yield { type: "reasoning", text: delta.thinking };
          else if (delta.type === "input_json_delta") {
            const pending = searchQueries.get(event.index);
            if (pending) pending.json += delta.partial_json;
            const tool = toolInputs.get(event.index);
            if (tool && delta.partial_json) yield { type: "tool_input", ...tool, delta: delta.partial_json };
          }
        } else if (event.type === "content_block_stop") {
          const pending = searchQueries.get(event.index);
          if (pending) {
            searchQueries.delete(event.index);
            yield {
              type: "activity",
              id: pending.id,
              name: "web_search",
              title: null,
              input: safeJson(pending.json),
              status: "running",
              output: null,
            };
          }
        }
      }
      const message = await stream.finalMessage();
      yield {
        type: "native",
        native: { provider: "anthropic", modelId: request.modelId, content: message.content },
      };
      for (const block of message.content) {
        if (block.type === "tool_use")
          yield { type: "tool_call", call: { id: block.id, name: block.name, input: block.input } };
      }
      yield {
        type: "usage",
        inputTokens:
          message.usage.input_tokens +
          (message.usage.cache_read_input_tokens ?? 0) +
          (message.usage.cache_creation_input_tokens ?? 0),
        outputTokens: message.usage.output_tokens,
        costUsd: null,
      };
      yield { type: "stop", reason: stopReason(message.stop_reason, message.content) };
    } catch (error) {
      throw mapAnthropicError(error, request.signal);
    }
  }

  async listModels(): Promise<DiscoveredModel[]> {
    try {
      const found: DiscoveredModel[] = [];
      for await (const model of this.client.models.list({ limit: 100 })) {
        const known = knownModel("anthropic", model.id);
        const listed = listPrice("anthropic", model.id);
        found.push({
          modelId: model.id,
          label: known?.label ?? model.display_name,
          contextTokens: model.max_input_tokens ?? known?.contextTokens ?? null,
          supportsEffort: Boolean(model.capabilities?.effort?.supported ?? known?.efforts.length),
          supportsImages: Boolean(model.capabilities?.image_input?.supported ?? true),
          inputPerMillionUsd: listed?.inputPerMillionUsd ?? null,
          outputPerMillionUsd: listed?.outputPerMillionUsd ?? null,
        });
      }
      return found;
    } catch (error) {
      throw mapAnthropicError(error, undefined);
    }
  }

  async check(): Promise<CheckResult> {
    try {
      await this.client.models.list({ limit: 1 });
      return { ok: true, account: null };
    } catch (error) {
      const mapped = mapAnthropicError(error, undefined);
      if (mapped.code === "auth") return { ok: false, code: "invalid_key" };
      if (mapped.code === "unreachable") return { ok: false, code: "unreachable" };
      if (mapped.code === "rate_limited") return { ok: false, code: "rate_limited" };
      return { ok: false, code: "unknown" };
    }
  }
}

export function toAnthropicMessages(request: ProviderRequest): BetaMessageParam[] {
  const messages: BetaMessageParam[] = [];
  const latestUser = request.turns.at(-1)?.role === "user" ? request.turns.length - 1 : -1;
  for (const [index, turn] of request.turns.entries()) {
    if (index === latestUser) markCacheBreakpoint(messages);
    if (turn.role === "user") messages.push({ role: "user", content: turn.blocks.map(toUserBlock) });
    else pushRounds(messages, turn.rounds);
  }
  pushRounds(messages, request.pendingRounds.slice(0, -1));
  markCacheBreakpoint(messages);
  pushRounds(messages, request.pendingRounds.slice(-1));
  markCacheBreakpoint(messages);
  appendTurnContext(messages, request.context);
  return messages;
}

function appendTurnContext(messages: BetaMessageParam[], context: string | null | undefined): void {
  if (!context?.trim()) return;
  const last = messages.length - 1;
  const message = messages[last];
  const block: BetaContentBlockParam = { type: "text", text: context };
  if (message?.role !== "user") return;
  const content =
    typeof message.content === "string"
      ? [{ type: "text" as const, text: message.content }]
      : ([...(message.content ?? [])] as BetaContentBlockParam[]);
  messages[last] = { ...message, content: [...content, block] } as BetaMessageParam;
}

function markCacheBreakpoint(messages: BetaMessageParam[]): void {
  const last = messages.length - 1;
  const message = messages[last];
  if (!message || !Array.isArray(message.content)) return;
  const content = [...message.content] as BetaContentBlockParam[];
  for (let index = content.length - 1; index >= 0; index--) {
    const block = content[index];
    if (!block || uncacheableBlocks.has(block.type)) continue;
    if (block.type === "text" && !block.text.trim()) continue;
    if ("cache_control" in block && block.cache_control) return;
    content[index] = { ...block, cache_control: ephemeral } as BetaContentBlockParam;
    messages[last] = { ...message, content } as BetaMessageParam;
    return;
  }
}

export function pushRounds(messages: BetaMessageParam[], rounds: ProviderRound[]): void {
  for (const round of rounds) {
    let content: BetaContentBlockParam[];
    if (round.native && round.native.provider === "anthropic") {
      content = round.native.content as BetaContentBlockParam[];
    } else {
      content = [];
      if (round.text.trim()) content.push({ type: "text", text: round.text });
      for (const call of round.toolCalls) {
        content.push({ type: "tool_use", id: call.id, name: call.name, input: call.input as Record<string, unknown> });
      }
    }
    if (content.length === 0) continue;
    messages.push({ role: "assistant", content });
    if (round.toolResults.length > 0) {
      messages.push({
        role: "user",
        content: round.toolResults.map((result) => ({
          type: "tool_result" as const,
          tool_use_id: result.toolCallId,
          content: result.images?.length
            ? [
                ...(result.output.trim() ? [{ type: "text" as const, text: result.output }] : []),
                ...result.images.map(imageBlock),
              ]
            : result.output,
          is_error: result.isError,
        })),
      });
    }
  }
}

function imageBlock(image: ToolImage): BetaImageBlockParam {
  return {
    type: "image",
    source: {
      type: "base64",
      media_type: image.mime as "image/png" | "image/jpeg" | "image/gif" | "image/webp",
      data: image.base64,
    },
  };
}

function toUserBlock(block: ProviderUserBlock): BetaContentBlockParam {
  switch (block.type) {
    case "text":
      return { type: "text", text: block.text };
    case "image":
      return imageBlock(block);
    case "document":
      return {
        type: "document",
        title: block.name,
        source: { type: "base64", media_type: "application/pdf", data: block.base64 },
      };
    case "file_text":
      return { type: "text", text: `<file name="${block.name}">\n${block.text}\n</file>` };
    case "video":
      return { type: "text", text: `[Video ${block.name}, which this model cannot watch]` };
    case "audio":
      return { type: "text", text: `[Audio ${block.name}, which this model cannot hear]` };
  }
}

function stopReason(
  reason: string | null,
  content: BetaContentBlock[],
): "end" | "tool_calls" | "max_tokens" | "refusal" | "pause" {
  if (reason === "refusal") return "refusal";
  if (reason === "pause_turn") return "pause";
  if (reason === "max_tokens") return "max_tokens";
  if (reason === "tool_use" || content.some((block) => block.type === "tool_use")) return "tool_calls";
  return "end";
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function mapAnthropicError(error: unknown, signal: AbortSignal | undefined): ProviderError {
  if (error instanceof ProviderError) return error;
  if (signal?.aborted) return new ProviderError("aborted");
  if (error instanceof Anthropic.APIError && companyLimitReached(error.message))
    return new ProviderError("limit_reached");
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new ProviderError("auth");
  }
  if (error instanceof Anthropic.RateLimitError) return new ProviderError("rate_limited");
  if (error instanceof Anthropic.APIConnectionError) return new ProviderError("unreachable");
  if (error instanceof Anthropic.APIError && requestTooLarge(error.status, error.message))
    return new ProviderError("too_large", { detail: String(error.status) });
  if (error instanceof Anthropic.BadRequestError) {
    if (/credit balance/i.test(error.message)) return new ProviderError("no_credit");
    return new ProviderError("bad_request", { detail: String(error.status) });
  }
  if (error instanceof Anthropic.APIError) return new ProviderError("unknown", { detail: String(error.status) });
  return new ProviderError("unknown");
}
