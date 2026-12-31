import OpenAI from "openai";
import type {
  ChatCompletionContentPart,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
import { z } from "zod";
import { listPrice, modelDisplayName, reasoningEfforts, type Effort, type ProviderId } from "@polen/shared";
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
import { brand } from "@polen/shared/brand";
import type { OutboundFetch } from "../net/outbound-fetch.ts";

const googleOpenAiBaseUrl = "https://generativelanguage.googleapis.com/v1beta/openai/";

type Options = {
  provider: ProviderId;
  apiKey: string | null;
  baseUrl: string | null;
  fetch?: typeof fetch;
  outbound?: OutboundFetch;
};

export class OpenAiCompatibleAdapter implements ProviderAdapter {
  readonly runsOwnTools = false;
  readonly placesTurnContext = true;
  private readonly client: OpenAI;
  private readonly provider: ProviderId;

  constructor(options: Options) {
    this.provider = options.provider;
    const baseURL =
      options.provider === "google" ? googleOpenAiBaseUrl : options.provider === "openai" ? undefined : options.baseUrl;
    this.client = new OpenAI({
      apiKey: options.apiKey ?? "not-needed",
      baseURL: baseURL ?? undefined,
      maxRetries: options.fetch ? 0 : 2,
      defaultHeaders: options.provider === "openrouter" ? { "X-Title": brand.slug } : undefined,
      ...(options.fetch ? { fetch: options.fetch } : options.outbound ? { fetch: options.outbound } : {}),
    });
  }

  async *stream(request: ProviderRequest): AsyncGenerator<ProviderEvent> {
    const tools: ChatCompletionTool[] = request.tools.map((tool) => ({
      type: "function",
      function: { name: tool.name, description: tool.description, parameters: { type: "object", ...tool.inputSchema } },
    }));
    const reasoningEffort = request.supportsEffort && request.effort ? this.mapEffort(request.effort) : null;
    try {
      const stream = await this.client.chat.completions.create(
        {
          model: request.modelId,
          messages: toChatMessages(request, this.provider),
          stream: true,
          stream_options: { include_usage: true },
          ...(tools.length > 0 ? { tools } : {}),
          ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
        },
        { signal: request.signal },
      );
      const pendingCalls: PendingCall[] = [];
      const latestCallAt = new Map<number, PendingCall>();
      const repeatedNameAt = new Map<number, string>();
      const reasoningDetails = new ReasoningDetails();
      let finishReason: string | null = null;
      let assistantText = "";
      for await (const chunk of stream) {
        const choice = chunk.choices[0];
        if (choice) {
          const delta = choice.delta as typeof choice.delta & {
            reasoning_content?: string;
            reasoning?: string;
            reasoning_details?: unknown;
          };
          const reasoning = delta.reasoning_content ?? delta.reasoning;
          if (typeof reasoning === "string" && reasoning) yield { type: "reasoning", text: reasoning };
          reasoningDetails.add(delta.reasoning_details);
          if (delta.content) {
            assistantText += delta.content;
            yield { type: "text", text: delta.content };
          }
          for (const call of delta.tool_calls ?? []) {
            const current = latestCallAt.get(call.index);
            const repeatedName = repeatedNameAt.get(call.index);
            const boundary = current ? callBoundary(current, call, repeatedName) : "new";
            if (boundary === "repeated_name") {
              repeatedNameAt.set(call.index, call.function?.name ?? "");
              continue;
            }
            repeatedNameAt.delete(call.index);
            const carriedName = boundary === "new" && !call.function?.name ? (repeatedName ?? "") : "";
            const existing =
              boundary === "same" && current
                ? current
                : { id: "", shownId: "", name: carriedName, args: "", signature: null, position: pendingCalls.length };
            if (existing !== current) {
              pendingCalls.push(existing);
              latestCallAt.set(call.index, existing);
            }
            if (call.id) existing.id = call.id;
            existing.signature = googleThoughtSignature(call) ?? existing.signature;
            if (call.function?.name) existing.name += call.function.name;
            if (call.function?.arguments) existing.args += call.function.arguments;
            if (call.function?.arguments && existing.name) {
              existing.shownId ||= existing.id || `call_${existing.position}`;
              yield {
                type: "tool_input",
                id: existing.shownId,
                name: existing.name,
                delta: call.function.arguments,
              };
            }
          }
          if (choice.finish_reason) finishReason = choice.finish_reason;
        }
        if (chunk.usage) {
          yield {
            type: "usage",
            inputTokens: chunk.usage.prompt_tokens,
            outputTokens: chunk.usage.completion_tokens,
            costUsd: readOpenRouterCost(chunk.usage),
          };
        }
      }
      const streamed = pendingCalls.map((call) => ({
        ...call,
        id: call.shownId || call.id || `call_${call.position}`,
      }));
      const calls = streamed.map((call) => ({ id: call.id, name: call.name, input: parseArguments(call.args) }));
      const thoughtSignatures = Object.fromEntries(
        streamed.flatMap((call) => (call.signature ? [[call.id, call.signature]] : [])),
      );
      yield {
        type: "native",
        native: {
          provider: this.provider,
          modelId: request.modelId,
          content: {
            text: assistantText,
            calls,
            ...(reasoningDetails.size > 0 ? { reasoningDetails: reasoningDetails.list() } : {}),
            ...(Object.keys(thoughtSignatures).length > 0 ? { thoughtSignatures } : {}),
          },
        },
      };
      for (const call of calls) yield { type: "tool_call", call };
      yield {
        type: "stop",
        reason:
          calls.length > 0
            ? "tool_calls"
            : finishReason === "length"
              ? "max_tokens"
              : finishReason === "content_filter"
                ? "refusal"
                : "end",
      };
    } catch (error) {
      throw mapOpenAiError(error, request.signal);
    }
  }

  async listModels(): Promise<DiscoveredModel[]> {
    try {
      const found: DiscoveredModel[] = [];
      for await (const model of this.client.models.list()) {
        const extra = model as typeof model & ListedModelExtra;
        const modelId = model.id.replace(/^models\//, "");
        if (!this.isChatModel(modelId) || !listedAsChat(extra)) continue;
        const pricing = extra.pricing;
        const listed = listPrice(this.provider, modelId);
        found.push({
          modelId,
          label: modelDisplayName(extra.name ?? null, modelId),
          contextTokens: extra.context_length ?? extra.context_window ?? null,
          supportsEffort: this.modelSupportsEffort(modelId, extra),
          supportsImages: true,
          inputPerMillionUsd:
            lowestPerMillionUsd(pricing?.input ?? pricing?.prompt, pricing?.input_tiers) ??
            listed?.inputPerMillionUsd ??
            null,
          outputPerMillionUsd:
            lowestPerMillionUsd(pricing?.output ?? pricing?.completion, pricing?.output_tiers) ??
            listed?.outputPerMillionUsd ??
            null,
        });
      }
      return found;
    } catch (error) {
      throw mapOpenAiError(error, undefined);
    }
  }

  async check(): Promise<CheckResult> {
    try {
      const models = await this.listModels();
      if (models.length === 0) return { ok: false, code: "no_models" };
      return { ok: true, account: null };
    } catch (error) {
      const mapped = mapOpenAiError(error, undefined);
      if (mapped.code === "auth") return { ok: false, code: "invalid_key" };
      if (mapped.code === "no_credit") return { ok: false, code: "no_credit" };
      if (mapped.code === "unreachable") return { ok: false, code: "unreachable" };
      if (mapped.code === "rate_limited") return { ok: false, code: "rate_limited" };
      return { ok: false, code: "unknown" };
    }
  }

  private isChatModel(modelId: string): boolean {
    if (this.provider === "openai") {
      return (
        /^(gpt-|o\d|chatgpt-)/.test(modelId) && !/(audio|realtime|transcribe|tts|image|search|embedding)/.test(modelId)
      );
    }
    if (this.provider === "google") return /^gemini/.test(modelId) && !/(embedding|imagen|tts|image)/.test(modelId);
    return !/(embed|whisper|tts|dall-e|moderation)/i.test(modelId) && !/-batch$/i.test(modelId);
  }

  private modelSupportsEffort(modelId: string, listed: ListedModelExtra): boolean {
    if (this.provider === "openrouter" && listed.supported_parameters) {
      return listed.supported_parameters.includes("reasoning");
    }
    return reasoningEfforts(this.provider, modelId).length > 0;
  }

  private mapEffort(effort: Effort): "low" | "medium" | "high" | "xhigh" | "max" {
    if (this.provider === "openai") return effort;
    if (effort === "xhigh" || effort === "max") return "high";
    return effort;
  }
}

type ListedCost = string | number;

type ListedModelExtra = {
  supported_parameters?: string[];
  context_length?: number;
  context_window?: number;
  name?: string;
  type?: string;
  pricing?: {
    prompt?: ListedCost;
    completion?: ListedCost;
    input?: ListedCost;
    output?: ListedCost;
    input_tiers?: { cost: ListedCost }[];
    output_tiers?: { cost: ListedCost }[];
  };
};

export function listedAsChat(model: Pick<ListedModelExtra, "type">): boolean {
  return model.type === undefined || model.type === "language";
}

export function lowestPerMillionUsd(
  base: ListedCost | undefined,
  tiers: { cost: ListedCost }[] | undefined,
): number | null {
  const prices = [base, ...(tiers ?? []).map((tier) => tier.cost)]
    .filter((cost): cost is ListedCost => cost !== undefined && cost !== "")
    .map(Number)
    .filter((cost) => Number.isFinite(cost) && cost >= 0)
    .map((cost) => cost * 1_000_000);
  return prices.length === 0 ? null : Math.min(...prices);
}

const ReasoningDetail = z.looseObject({ type: z.string(), index: z.number().int().optional() });
type ReasoningDetail = z.infer<typeof ReasoningDetail>;

const StoredReasoning = z.object({ reasoningDetails: z.array(ReasoningDetail).max(200).optional() });

const joinedReasoningFields = ["text", "summary", "data"] as const;

export class ReasoningDetails {
  private readonly byIndex = new Map<number, ReasoningDetail>();

  get size(): number {
    return this.byIndex.size;
  }

  add(raw: unknown): void {
    const parsed = z.array(ReasoningDetail).safeParse(raw);
    if (!parsed.success) return;
    for (const [position, detail] of parsed.data.entries()) {
      const index = detail.index ?? position;
      const known = this.byIndex.get(index);
      if (!known || known.type !== detail.type) {
        this.byIndex.set(index, { ...detail });
        continue;
      }
      const merged: ReasoningDetail = { ...known, ...detail };
      for (const field of joinedReasoningFields) {
        const before = known[field];
        const after = detail[field];
        if (typeof before === "string" && typeof after === "string") merged[field] = before + after;
      }
      this.byIndex.set(index, merged);
    }
  }

  list(): ReasoningDetail[] {
    return [...this.byIndex.entries()].sort(([a], [b]) => a - b).map(([, detail]) => detail);
  }
}

export function toChatMessages(request: ProviderRequest, provider: ProviderId): ChatCompletionMessageParam[] {
  const messages: ChatCompletionMessageParam[] = [{ role: "system", content: request.system }];
  const owner = { provider, modelId: request.modelId };
  const context = request.context?.trim() ? request.context : null;
  const latestUser = request.turns.findLastIndex((turn) => turn.role === "user");
  for (const [index, turn] of request.turns.entries()) {
    if (turn.role === "user") {
      const parts = turn.blocks.map((block) => toPart(block, provider));
      if (index === latestUser && context) parts.push({ type: "text", text: context });
      messages.push({ role: "user", content: parts });
    } else pushRounds(messages, turn.rounds, owner);
  }
  pushRounds(messages, request.pendingRounds, owner);
  if (latestUser === -1 && context) messages.push({ role: "user", content: [{ type: "text", text: context }] });
  return messages;
}

type PendingCall = {
  id: string;
  shownId: string;
  name: string;
  args: string;
  signature: string | null;
  position: number;
};

function isCompleteJson(text: string): boolean {
  if (!text.trim()) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

export type CallBoundary = "same" | "new" | "repeated_name";

export function callBoundary(
  current: Pick<PendingCall, "id" | "name" | "args">,
  delta: {
    id?: string | undefined;
    function?: { name?: string | undefined; arguments?: string | undefined } | undefined;
  },
  repeatedName?: string,
): CallBoundary {
  if (delta.id && current.id && delta.id !== current.id) return "new";
  if (!current.name || !isCompleteJson(current.args)) return "same";
  const name = delta.function?.name;
  const args = delta.function?.arguments;
  if (name && name !== current.name) return "new";
  if (args && (name || repeatedName)) return "new";
  return name ? "repeated_name" : "same";
}

const GoogleToolCallExtra = z.object({
  extra_content: z.object({ google: z.object({ thought_signature: z.string().min(1).max(200_000) }) }),
});

const StoredThoughtSignatures = z.object({
  thoughtSignatures: z.record(z.string(), z.string().min(1).max(200_000)).optional(),
});

export const skipThoughtSignature = "skip_thought_signature_validator";

export function googleThoughtSignature(call: unknown): string | null {
  const parsed = GoogleToolCallExtra.safeParse(call);
  return parsed.success ? parsed.data.extra_content.google.thought_signature : null;
}

function thoughtSignaturesToReplay(
  round: ProviderRound,
  owner: { provider: ProviderId; modelId: string } | null,
): Record<string, string> | null {
  if (owner?.provider !== "google") return null;
  if (round.native?.provider !== owner.provider || round.native.modelId !== owner.modelId) return {};
  const stored = StoredThoughtSignatures.safeParse(round.native.content);
  return (stored.success ? stored.data.thoughtSignatures : undefined) ?? {};
}

type ReplayedToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  extra_content?: { google: { thought_signature: string } };
};

function replayedToolCalls(round: ProviderRound, signatures: Record<string, string> | null): ReplayedToolCall[] {
  return round.toolCalls.map((call, position) => {
    const signature = signatures ? (signatures[call.id] ?? (position === 0 ? skipThoughtSignature : null)) : null;
    return {
      id: call.id,
      type: "function",
      function: { name: call.name, arguments: JSON.stringify(call.input ?? {}) },
      ...(signature ? { extra_content: { google: { thought_signature: signature } } } : {}),
    };
  });
}

function reasoningToReplay(round: ProviderRound, owner: { provider: ProviderId; modelId: string } | null) {
  if (!owner || round.native?.provider !== owner.provider || round.native.modelId !== owner.modelId) return null;
  const stored = StoredReasoning.safeParse(round.native.content);
  const details = stored.success ? stored.data.reasoningDetails : undefined;
  return details && details.length > 0 ? details : null;
}

export function pushRounds(
  messages: ChatCompletionMessageParam[],
  rounds: ProviderRound[],
  owner: { provider: ProviderId; modelId: string } | null = null,
): void {
  for (const round of rounds) {
    if (!round.text.trim() && round.toolCalls.length === 0) continue;
    const reasoning = reasoningToReplay(round, owner);
    messages.push({
      role: "assistant",
      content: round.text || null,
      ...(reasoning ? { reasoning_details: reasoning } : {}),
      ...(round.toolCalls.length > 0
        ? { tool_calls: replayedToolCalls(round, thoughtSignaturesToReplay(round, owner)) }
        : {}),
    });
    for (const result of round.toolResults) {
      messages.push({ role: "tool", tool_call_id: result.toolCallId, content: result.output });
    }
    const shown = round.toolResults.filter((result) => result.images?.length);
    if (shown.length > 0) {
      messages.push({
        role: "user",
        content: shown.flatMap((result): ChatCompletionContentPart[] => [
          { type: "text", text: `Images returned by tool call ${result.toolCallId}:` },
          ...(result.images ?? []).map((image): ChatCompletionContentPart => ({
            type: "image_url",
            image_url: { url: `data:${image.mime};base64,${image.base64}` },
          })),
        ]),
      });
    }
  }
}

function toPart(block: ProviderUserBlock, provider: ProviderId): ChatCompletionContentPart {
  switch (block.type) {
    case "text":
      return { type: "text", text: block.text };
    case "image":
      return { type: "image_url", image_url: { url: `data:${block.mime};base64,${block.base64}` } };
    case "document":
      if (provider === "openai") {
        return { type: "file", file: { filename: block.name, file_data: `data:${block.mime};base64,${block.base64}` } };
      }
      return {
        type: "text",
        text: block.text
          ? `<file name="${block.name}">\n${block.text}\n</file>`
          : `[Attached file ${block.name} could not be read by this model]`,
      };
    case "file_text":
      return { type: "text", text: `<file name="${block.name}">\n${block.text}\n</file>` };
    case "video":
      return { type: "file", file: { filename: block.name, file_data: `data:${block.mime};base64,${block.base64}` } };
    case "audio":
      return {
        type: "file",
        file: { filename: block.name, data: block.base64, media_type: block.mime },
      } as unknown as ChatCompletionContentPart;
  }
}

function parseArguments(text: string): unknown {
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { __invalid_json: text };
  }
}

function readOpenRouterCost(usage: unknown): number | null {
  const cost = (usage as { cost?: unknown }).cost;
  return typeof cost === "number" ? cost : null;
}

export function mapOpenAiError(error: unknown, signal: AbortSignal | undefined): ProviderError {
  if (error instanceof ProviderError) return error;
  if (signal?.aborted) return new ProviderError("aborted");
  if (error instanceof OpenAI.APIError && companyLimitReached(error.message)) return new ProviderError("limit_reached");
  if (error instanceof OpenAI.AuthenticationError || error instanceof OpenAI.PermissionDeniedError) {
    return new ProviderError("auth");
  }
  if (error instanceof OpenAI.RateLimitError) {
    const code = (error.error as { code?: string } | undefined)?.code;
    return new ProviderError(code === "insufficient_quota" ? "no_credit" : "rate_limited");
  }
  if (error instanceof OpenAI.APIConnectionError) return new ProviderError("unreachable");
  if (error instanceof OpenAI.APIError) {
    if (requestTooLarge(error.status, error.message))
      return new ProviderError("too_large", { detail: String(error.status) });
    if (error.status === 402) return new ProviderError("no_credit");
    if (error.status === 400) return new ProviderError("bad_request", { detail: "400" });
    return new ProviderError("unknown", { detail: String(error.status) });
  }
  return new ProviderError("unknown");
}
