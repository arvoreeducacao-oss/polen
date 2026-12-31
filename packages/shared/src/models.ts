import { z } from "zod";
import type { ProviderId } from "./connections.ts";
import { listPriceRows } from "./list-prices.ts";

export const effortLevels = ["low", "medium", "high", "xhigh", "max"] as const;
export const Effort = z.enum(effortLevels);
export type Effort = z.infer<typeof Effort>;

export const ModelOption = z.object({
  connectionId: z.string(),
  provider: z.string(),
  modelId: z.string(),
  label: z.string(),
  contextTokens: z.number().int().nullable(),
  inputPerMillionUsd: z.number().nullable(),
  outputPerMillionUsd: z.number().nullable(),
  efforts: z.array(Effort),
  defaultEffort: Effort.nullable(),
  supportsImages: z.boolean(),
  supportsTools: z.boolean(),
  recommended: z.boolean(),
});
export type ModelOption = z.infer<typeof ModelOption>;

export const ModelSelection = z.object({
  connectionId: z.string(),
  modelId: z.string(),
});
export type ModelSelection = z.infer<typeof ModelSelection>;

export const LastChatModel = z.object({ model: ModelSelection.nullable().default(null) });
export type LastChatModel = z.infer<typeof LastChatModel>;

export const NewChatModel = z.object({
  selection: ModelSelection.nullable(),
  replaced: z
    .object({
      connectionId: z.string(),
      modelId: z.string(),
      label: z.string(),
      reason: z.enum(["limited", "unavailable"]),
    })
    .nullable(),
});
export type NewChatModel = z.infer<typeof NewChatModel>;

type KnownModel = {
  modelId: string;
  label: string;
  contextTokens: number | null;
  inputPerMillionUsd: number | null;
  outputPerMillionUsd: number | null;
  efforts: Effort[];
  defaultEffort: Effort | null;
  supportsImages: boolean;
  recommended?: boolean;
  aliases?: string[];
};

const allEfforts: Effort[] = ["low", "medium", "high", "xhigh", "max"];

export const anthropicModels: KnownModel[] = [
  {
    modelId: "claude-opus-5-5",
    label: "Opus 5.5",
    contextTokens: 1_000_000,
    inputPerMillionUsd: 4,
    outputPerMillionUsd: 20,
    efforts: allEfforts,
    defaultEffort: "medium",
    supportsImages: true,
    recommended: true,
    aliases: ["opus"],
  },
  {
    modelId: "claude-sonnet-5-5",
    label: "Sonnet 5.5",
    contextTokens: 1_000_000,
    inputPerMillionUsd: 2,
    outputPerMillionUsd: 10,
    efforts: allEfforts,
    defaultEffort: "high",
    supportsImages: true,
    aliases: ["sonnet"],
  },
  {
    modelId: "claude-haiku-5-5",
    label: "Haiku 5.5",
    contextTokens: 1_000_000,
    inputPerMillionUsd: 0.1,
    outputPerMillionUsd: 0.5,
    efforts: allEfforts,
    defaultEffort: "medium",
    supportsImages: true,
    aliases: ["haiku"],
  },
  {
    modelId: "claude-fable-5-2",
    label: "Fable 5.2",
    contextTokens: 1_000_000,
    inputPerMillionUsd: 8,
    outputPerMillionUsd: 40,
    efforts: allEfforts,
    defaultEffort: "high",
    supportsImages: true,
    aliases: ["fable"],
  },
];

export function knownModel(provider: ProviderId, modelId: string): KnownModel | null {
  if (provider === "anthropic" || provider === "claude_code") {
    return anthropicModels.find((model) => model.modelId === modelId || model.aliases?.includes(modelId)) ?? null;
  }
  return null;
}

const anthropicGateways = new Set<ProviderId>(["vercel", "openrouter"]);

export function anthropicModelBehindGateway(provider: ProviderId, modelId: string): KnownModel | null {
  if (!anthropicGateways.has(provider) || !modelId.startsWith("anthropic/")) return null;
  return knownModel("anthropic", modelId.slice("anthropic/".length).replaceAll(".", "-"));
}

const basicEfforts: Effort[] = ["low", "medium", "high"];
const openAiReasoningModel = /^(o\d|gpt-5)/;
const googleReasoningModel = /^gemini-(2\.5|3)/;

export function reasoningEfforts(provider: ProviderId, modelId: string): Effort[] {
  const known = knownModel(provider, modelId) ?? anthropicModelBehindGateway(provider, modelId);
  if (known) return known.efforts;
  const bare = modelId.replace(/^models\//, "");
  if (provider === "openai") return openAiReasoningModel.test(bare) ? basicEfforts : [];
  if (provider === "google") return googleReasoningModel.test(bare) ? basicEfforts : [];
  if (!anthropicGateways.has(provider)) return [];
  const slash = bare.indexOf("/");
  const owner = slash > 0 ? bare.slice(0, slash) : "";
  const name = bare.slice(slash + 1);
  if (owner === "openai" && openAiReasoningModel.test(name)) return basicEfforts;
  if (owner === "google" && googleReasoningModel.test(name)) return basicEfforts;
  return [];
}

export type ListPrice = { inputPerMillionUsd: number; outputPerMillionUsd: number; tiered: boolean };

const listPriceOwners: Partial<Record<ProviderId, keyof typeof listPriceRows>> = {
  anthropic: "anthropic",
  openai: "openai",
  google: "google",
};

function withoutSnapshotDate(modelId: string): string {
  return modelId
    .replace(/^models\//, "")
    .replace(/-\d{8}$/, "")
    .replace(/-\d{4}-\d{2}-\d{2}$/, "");
}

export function listPrice(provider: ProviderId, modelId: string): ListPrice | null {
  const owner = listPriceOwners[provider];
  if (!owner) return null;
  const rows = listPriceRows[owner];
  const aliased = owner === "anthropic" ? knownModel("anthropic", modelId)?.modelId : undefined;
  const key = [aliased, modelId, withoutSnapshotDate(modelId)].find(
    (candidate) => candidate !== undefined && Object.hasOwn(rows, candidate),
  );
  const row = key === undefined ? undefined : rows[key];
  if (!row) return null;
  return { inputPerMillionUsd: row[0], outputPerMillionUsd: row[1], tiered: row[2] === "tiered" };
}

const upperWords = new Set(["gpt", "oss", "ai", "llm", "vl", "it"]);
const lowerWords = new Set(["mini", "nano"]);

function looksLikeModelId(text: string): boolean {
  return text.includes("/") || /^[a-z0-9][a-z0-9._:-]*$/.test(text);
}

function prettyWord(word: string): string {
  if (upperWords.has(word)) return word.toUpperCase();
  if (lowerWords.has(word) || /^o\d/.test(word)) return word;
  if (/^\d+(\.\d+)?[bkm]$/.test(word) || /^a\d+b$/.test(word)) return word.toUpperCase();
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function prettyModelId(modelId: string): string {
  const bare = withoutSnapshotDate(modelId.slice(modelId.lastIndexOf("/") + 1)).replace(
    /(^|-)(\d)-(\d)(?=-|$)/g,
    "$1$2.$3",
  );
  const words = bare.split(/[-_]+/).filter(Boolean);
  const out: string[] = [];
  for (const word of words) {
    const previous = out.at(-1);
    if (previous === "GPT" && /^\d/.test(word)) out[out.length - 1] = `GPT-${word}`;
    else out.push(prettyWord(word));
  }
  return out.join(" ") || modelId;
}

export function modelDisplayName(label: string | null | undefined, modelId: string): string {
  const named = label?.trim().replace(/^[^:/]{1,40}:\s+/, "") ?? "";
  if (named && !looksLikeModelId(named)) return named;
  return prettyModelId(named || modelId);
}

export function modelOwner(modelId: string): string | null {
  const slash = modelId.indexOf("/");
  return slash > 0 ? modelId.slice(0, slash) : null;
}

export function planModels(provider: ProviderId): KnownModel[] {
  if (provider === "claude_code") {
    return anthropicModels.map((model) => ({ ...model, inputPerMillionUsd: null, outputPerMillionUsd: null }));
  }
  if (provider === "codex") {
    return [
      {
        modelId: "default",
        label: "Codex default",
        contextTokens: null,
        inputPerMillionUsd: null,
        outputPerMillionUsd: null,
        efforts: ["low", "medium", "high"],
        defaultEffort: "medium",
        supportsImages: true,
        recommended: true,
      },
    ];
  }
  if (provider === "gemini_cli") {
    return [
      {
        modelId: "default",
        label: "Gemini CLI default",
        contextTokens: null,
        inputPerMillionUsd: null,
        outputPerMillionUsd: null,
        efforts: [],
        defaultEffort: null,
        supportsImages: false,
        recommended: true,
      },
    ];
  }
  return [];
}

export function costMicros(
  inputTokens: number,
  outputTokens: number,
  inputPerMillionUsd: number | null,
  outputPerMillionUsd: number | null,
): number | null {
  if (inputPerMillionUsd === null || outputPerMillionUsd === null) return null;
  return Math.round(inputTokens * inputPerMillionUsd + outputTokens * outputPerMillionUsd);
}

export function formatUsd(micros: number): string {
  const dollars = micros / 1_000_000;
  if (dollars === 0) return "$0";
  if (dollars < 0.01) return "<$0.01";
  return `$${dollars.toFixed(2)}`;
}

export const modelTiers = ["capable", "balanced", "fast"] as const;
export const ModelTier = z.enum(modelTiers);
export type ModelTier = z.infer<typeof ModelTier>;

export function modelTier(modelId: string): ModelTier | null {
  if (/opus|fable|mythos|pro\b|-pro|large/.test(modelId)) return "capable";
  if (/sonnet|medium/.test(modelId)) return "balanced";
  if (/haiku|mini|flash|nano|small|lite/.test(modelId)) return "fast";
  return null;
}

export const autoSelection = { connectionId: "auto", modelId: "auto" } as const;

export function isAuto(selection: { connectionId: string; modelId: string } | null | undefined): boolean {
  return selection?.connectionId === "auto" && selection.modelId === "auto";
}

export function looksQuick(text: string, attachments: number): boolean {
  return attachments === 0 && text.length < 280 && !text.includes("```") && text.split("\n").length < 6;
}
