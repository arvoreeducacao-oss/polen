import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { z } from "zod";
import {
  guessModelKind,
  maxCompanyModelRates,
  maxMicrosPerMillion,
  modelDisplayName,
  providers,
  type CompanyKeyCheck,
  type CompanyModel,
  type CompanyModelKind,
  type CompanyModelRate,
  type CompanyProvider,
} from "@polen/shared";

export type HostLookup = (host: string) => Promise<string[]>;

export const systemLookup: HostLookup = async (host) =>
  (await dnsLookup(host, { all: true, verbatim: true })).map((entry) => entry.address);

const fixedBases: Partial<Record<CompanyProvider, string>> = {
  anthropic: "https://api.anthropic.com",
  openai: "https://api.openai.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta/openai",
};

export function upstreamBase(provider: CompanyProvider, baseUrl: string | null): string {
  const base = provider === "custom" ? baseUrl : (fixedBases[provider] ?? providers[provider].defaultBaseUrl ?? null);
  if (!base) throw new UpstreamRefused();
  return base.replace(/\/+$/, "");
}

export class UpstreamRefused extends Error {
  constructor() {
    super("upstream_refused");
  }
}

function ipv4Private(address: string): boolean {
  const [a = 0, b = 0] = address.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

export function ipv6Groups(address: string): number[] | null {
  let text = address.toLowerCase().replace(/%.*$/, "");
  if (isIP(text) !== 6) return null;
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number) as [number, number, number, number];
    text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = "", tail] = text.split("::");
  const front = head ? head.split(":") : [];
  const back = tail ? tail.split(":") : [];
  const gap = tail === undefined ? 0 : 8 - front.length - back.length;
  const groups = [...front, ...Array<string>(gap).fill("0"), ...back].map((group) => Number.parseInt(group, 16));
  return groups.length === 8 && groups.every((group) => group >= 0 && group <= 0xffff) ? groups : null;
}

function ipv4Of(high: number, low: number): string {
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}

function leadingZeros(groups: number[], count: number): boolean {
  return groups.slice(0, count).every((group) => group === 0);
}

function translatedIpv4(groups: number[]): string | null {
  const [g0, g1, g2, g3, g4, g5, g6 = 0, g7 = 0] = groups;
  const mapped = leadingZeros(groups, 5) && g5 === 0xffff;
  const nat64 = g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  return mapped || nat64 ? ipv4Of(g6, g7) : null;
}

export function embeddedIpv4(address: string): string | null {
  const groups = ipv6Groups(address);
  if (!groups) return null;
  const [g0, g1 = 0, g2 = 0, , , , g6 = 0, g7 = 0] = groups;
  if (leadingZeros(groups, 6)) return ipv4Of(g6, g7);
  if (g0 === 0x2002) return ipv4Of(g1, g2);
  return translatedIpv4(groups);
}

export function privateAddress(address: string): boolean {
  if (isIP(address) === 4) return ipv4Private(address);
  const groups = ipv6Groups(address);
  if (!groups) return true;
  const translated = translatedIpv4(groups);
  if (translated) return ipv4Private(translated);
  const [g0 = 0, g1, g2] = groups;
  return (
    leadingZeros(groups, 6) ||
    (g0 === 0x64 && g1 === 0xff9b && g2 === 1) ||
    g0 === 0x2002 ||
    (g0 === 0x2001 && g1 === 0) ||
    (g0 & 0xfe00) === 0xfc00 ||
    (g0 & 0xffc0) === 0xfe80 ||
    (g0 & 0xffc0) === 0xfec0 ||
    (g0 & 0xff00) === 0xff00
  );
}

export async function assertPublicHttps(url: string, lookup: HostLookup): Promise<void> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new UpstreamRefused();
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : await lookup(host).catch(() => []);
  if (addresses.length === 0 || addresses.some(privateAddress)) throw new UpstreamRefused();
}

export function authHeaders(provider: CompanyProvider, key: string): Record<string, string> {
  return provider === "anthropic"
    ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
    : { authorization: `Bearer ${key}` };
}

const Cost = z.union([z.string().max(40), z.number()]);
const TierBound = z.number().int().nonnegative().optional().catch(undefined);
const CostTier = z.object({ cost: Cost, min: TierBound, max: TierBound });
type CostTier = z.infer<typeof CostTier>;

const ListedModel = z.object({
  id: z.string().min(1).max(200),
  display_name: z.string().max(200).optional(),
  name: z.string().max(200).optional(),
  owned_by: z.string().max(100).optional(),
  type: z.string().max(40).optional(),
  pricing: z
    .object({
      input: Cost.optional(),
      output: Cost.optional(),
      prompt: Cost.optional(),
      completion: Cost.optional(),
      input_cache_read: Cost.optional(),
      input_cache_write: Cost.optional(),
      input_tiers: z.array(CostTier).max(20).optional(),
      output_tiers: z.array(CostTier).max(20).optional(),
      input_cache_read_tiers: z.array(CostTier).max(20).optional(),
      input_cache_write_tiers: z.array(CostTier).max(20).optional(),
    })
    .optional(),
  architecture: z.object({ output_modalities: z.array(z.string().max(40)).max(10).optional() }).optional(),
  context_window: z.number().int().positive().optional().catch(undefined),
  context_length: z.number().int().positive().optional().catch(undefined),
});
type ListedModel = z.infer<typeof ListedModel>;

const ModelList = z.object({ data: z.array(z.unknown()).max(2000) });

const maxListedModels = 1000;

function perMillionMicros(costPerToken: string | number | undefined): number | null {
  if (costPerToken === undefined) return null;
  const value = Number(costPerToken);
  if (!Number.isFinite(value) || value < 0) return null;
  const micros = Math.round(value * 1_000_000_000_000);
  return micros <= maxMicrosPerMillion ? micros : null;
}

function lowestTier(base: string | number | undefined, tiers: { cost: string | number }[] | undefined) {
  const costs = [base, ...(tiers ?? []).map((tier) => tier.cost)]
    .map(perMillionMicros)
    .filter((micros): micros is number => micros !== null);
  return costs.length === 0 ? null : Math.min(...costs);
}

function costAt(base: string | number | undefined, tiers: CostTier[] | undefined, promptTokens: number) {
  const tier = tiers?.find(
    (candidate) =>
      (candidate.min ?? 0) <= promptTokens && (candidate.max === undefined || promptTokens < candidate.max),
  );
  return perMillionMicros(tier ? tier.cost : base);
}

function listedRates(pricing: ListedModel["pricing"]): CompanyModelRate[] | null {
  if (!pricing) return null;
  const tierLists = [
    pricing.input_tiers,
    pricing.output_tiers,
    pricing.input_cache_read_tiers,
    pricing.input_cache_write_tiers,
  ];
  const starts = [...new Set([0, ...tierLists.flatMap((tiers) => (tiers ?? []).map((tier) => tier.min ?? 0))])]
    .sort((a, b) => a - b)
    .slice(0, maxCompanyModelRates);
  const rates: CompanyModelRate[] = [];
  for (const start of starts) {
    const input = costAt(pricing.input ?? pricing.prompt, pricing.input_tiers, start);
    const output = costAt(pricing.output ?? pricing.completion, pricing.output_tiers, start);
    if (input === null || output === null) return null;
    rates.push({
      fromPromptTokens: start,
      inputMicrosPerMillion: input,
      outputMicrosPerMillion: output,
      cacheReadMicrosPerMillion: costAt(pricing.input_cache_read, pricing.input_cache_read_tiers, start),
      cacheWriteMicrosPerMillion: costAt(pricing.input_cache_write, pricing.input_cache_write_tiers, start),
    });
  }
  const tellsMore =
    rates.length > 1 ||
    rates.some((rate) => rate.cacheReadMicrosPerMillion !== null || rate.cacheWriteMicrosPerMillion !== null);
  return tellsMore ? rates : null;
}

function listedKind(model: ListedModel): CompanyModelKind {
  if (/-batch$/i.test(model.id)) return "batch";
  const type = model.type?.toLowerCase();
  if (type === "language") return "chat";
  if (type === "embedding") return "embedding";
  if (type === "image" || type === "video") return "image";
  if (type) return "other";
  const outputs = model.architecture?.output_modalities;
  if (outputs?.includes("text")) return guessModelKind(model.id) === "embedding" ? "embedding" : "chat";
  if (outputs?.includes("image")) return "image";
  if (outputs) return "other";
  return guessModelKind(model.id);
}

export function toCompanyModel(model: ListedModel): CompanyModel {
  const pricing = model.pricing;
  const input = lowestTier(pricing?.input ?? pricing?.prompt, pricing?.input_tiers);
  const output = lowestTier(pricing?.output ?? pricing?.completion, pricing?.output_tiers);
  const slash = model.id.indexOf("/");
  const owner = model.owned_by ?? (slash > 0 ? model.id.slice(0, slash) : undefined);
  const rates = input === null || output === null ? null : listedRates(pricing);
  return {
    id: model.id,
    label: modelDisplayName(model.name ?? model.display_name ?? null, model.id),
    kind: listedKind(model),
    ...(owner ? { owner } : {}),
    price: input === null || output === null ? null : { inputMicrosPerMillion: input, outputMicrosPerMillion: output },
    tiered: (pricing?.input_tiers?.length ?? 0) > 1 || (pricing?.output_tiers?.length ?? 0) > 1,
    ...(rates ? { rates } : {}),
    ...(model.context_window || model.context_length
      ? { contextTokens: model.context_window ?? model.context_length }
      : {}),
  };
}

export function toCompanyModels(data: readonly unknown[]): CompanyModel[] {
  const models: CompanyModel[] = [];
  for (const entry of data) {
    const listed = ListedModel.safeParse(entry);
    if (listed.success) models.push(toCompanyModel(listed.data));
    if (models.length >= maxListedModels) break;
  }
  return models;
}

export type KeyCheckDeps = { fetch: typeof fetch; customFetch?: typeof fetch; lookup: HostLookup; timeoutMs?: number };

export function upstreamFetch(deps: KeyCheckDeps, provider: CompanyProvider): typeof fetch {
  return provider === "custom" ? (deps.customFetch ?? deps.fetch) : deps.fetch;
}

export async function checkKey(
  deps: KeyCheckDeps,
  provider: CompanyProvider,
  baseUrl: string | null,
  key: string,
): Promise<CompanyKeyCheck> {
  let base: string;
  try {
    base = upstreamBase(provider, baseUrl);
    if (provider === "custom") await assertPublicHttps(base, deps.lookup);
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  let response: Response;
  try {
    response = await upstreamFetch(deps, provider)(
      `${base}${provider === "anthropic" ? "/v1/models?limit=1000" : "/models"}`,
      {
        headers: authHeaders(provider, key),
        redirect: "error",
        signal: AbortSignal.timeout(deps.timeoutMs ?? 10_000),
      },
    );
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  if (response.status === 401 || response.status === 403) return { ok: false, reason: "key_refused" };
  if (response.status === 402 || response.status === 429) return { ok: false, reason: "quota" };
  if (!response.ok) return { ok: false, reason: "unknown" };
  const listed = ModelList.safeParse(await response.json().catch(() => undefined));
  if (!listed.success) return { ok: false, reason: "unknown" };
  return { ok: true, models: toCompanyModels(listed.data.data) };
}
