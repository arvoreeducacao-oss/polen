import type { CompanyProvider } from "@polen/shared";
import type { PersonLimit } from "./rules.ts";
import { outputTokensWhenUnbounded } from "./meter.ts";
import { rateFor, type MeterPrice, type SpendState } from "./usage.ts";

const maxChoices = 1_000;

type OutputField = "max_tokens" | "max_completion_tokens" | "max_output_tokens";

const outputFields: readonly OutputField[] = ["max_tokens", "max_completion_tokens", "max_output_tokens"];

export function remainingMicros(limit: PersonLimit, spend: SpendState): number | null {
  const left = [
    limit.limitMicros === null ? null : limit.limitMicros - spend.personSpent,
    limit.groupTotalMicros === null ? null : limit.groupTotalMicros - spend.groupSpent,
  ].filter((value): value is number => value !== null);
  return left.length > 0 ? Math.max(0, Math.min(...left)) : null;
}

export function affordableOutputTokens(
  remaining: number | null,
  price: MeterPrice | null,
  promptTokens: number,
): number | null {
  if (remaining === null || !price) return null;
  const outputMicrosPerMillion = rateFor(price, promptTokens).outputMicrosPerMillion;
  if (outputMicrosPerMillion <= 0) return null;
  return Math.floor((remaining * 1_000_000) / outputMicrosPerMillion);
}

function bodyOf(json: unknown): Record<string, unknown> | null {
  return typeof json === "object" && json !== null && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
}

function positiveWhole(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.floor(value) : null;
}

export function requestedChoices(json: unknown): number {
  return Math.min(positiveWhole(bodyOf(json)?.n) ?? 1, maxChoices);
}

export function outputField(suffix: string, provider: CompanyProvider, json: unknown): OutputField | null {
  const body = bodyOf(json);
  if (!body) return null;
  if (suffix === "/v1/messages") return "max_tokens";
  if (suffix === "/v1/responses") return "max_output_tokens";
  if (suffix !== "/v1/chat/completions") return null;
  if (typeof body.max_completion_tokens === "number") return "max_completion_tokens";
  if (typeof body.max_tokens === "number") return "max_tokens";
  return provider === "openai" ? "max_completion_tokens" : "max_tokens";
}

export function withOutputCap(json: unknown, field: OutputField, perChoice: number): unknown {
  const body = bodyOf(json);
  if (!body) return json;
  const changes: Partial<Record<OutputField, number>> = {};
  for (const name of outputFields) {
    if (!(name in body)) continue;
    const asked = body[name];
    if (typeof asked === "number" && asked <= perChoice) continue;
    changes[name] = typeof asked === "number" ? perChoice : Math.min(perChoice, outputTokensWhenUnbounded);
  }
  if (!(field in body) && perChoice < outputTokensWhenUnbounded) changes[field] = perChoice;
  return Object.keys(changes).length > 0 ? { ...body, ...changes } : json;
}
