import {
  companyModelOwner,
  guessModelKind,
  modelTier,
  type CompanyModelKind,
  type CompanyModelPrice,
  type CompanyModelRule,
} from "@polen/shared";
import { audienceReachesAnyone } from "./prices.ts";

export const mainOwners = ["anthropic", "openai", "google"] as const;

const ownerNames: Record<string, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  mistral: "Mistral",
  meta: "Meta",
  deepseek: "DeepSeek",
  alibaba: "Alibaba",
  xai: "xAI",
  amazon: "Amazon",
  cohere: "Cohere",
  moonshotai: "Moonshot AI",
  zai: "Z.ai",
  nvidia: "NVIDIA",
  perplexity: "Perplexity",
  microsoft: "Microsoft",
  openrouter: "OpenRouter",
  vercel: "Vercel",
  custom: "Custom",
};

export function ownerName(owner: string): string {
  return ownerNames[owner] ?? owner.charAt(0).toUpperCase() + owner.slice(1);
}

export function ruleOwner(rule: CompanyModelRule): string {
  if (rule.owner) return rule.owner;
  if (rule.kind === "engine" || rule.modelId === null) return rule.provider ?? "custom";
  return companyModelOwner({ id: rule.modelId }, rule.provider ?? "custom");
}

export function ruleModelKind(rule: CompanyModelRule): CompanyModelKind {
  if (rule.kind === "engine" || rule.modelId === null) return "chat";
  return rule.modelKind ?? guessModelKind(rule.modelId);
}

export type CostTier = 1 | 2 | 3;

export function costTier(price: CompanyModelPrice | null): CostTier | null {
  if (!price) return null;
  if (price.outputMicrosPerMillion < 2_000_000) return 1;
  if (price.outputMicrosPerMillion <= 20_000_000) return 2;
  return 3;
}

export function visibleRules(
  rows: readonly CompanyModelRule[],
  filter: { query: string; showAll: boolean },
): CompanyModelRule[] {
  const query = filter.query.trim().toLowerCase();
  return rows.filter((rule) => {
    if (!filter.showAll && ruleModelKind(rule) !== "chat") return false;
    if (!query) return true;
    return [rule.label, rule.modelId ?? "", ownerName(ruleOwner(rule))].some((text) =>
      text.toLowerCase().includes(query),
    );
  });
}

export type RuleGroup = { owner: string; name: string; rules: CompanyModelRule[]; allowed: number };

export function groupRules(rows: readonly CompanyModelRule[]): RuleGroup[] {
  const byOwner = new Map<string, CompanyModelRule[]>();
  for (const rule of rows) {
    const owner = ruleOwner(rule);
    byOwner.set(owner, [...(byOwner.get(owner) ?? []), rule]);
  }
  const rank = (owner: string) => {
    const index = (mainOwners as readonly string[]).indexOf(owner);
    return index === -1 ? mainOwners.length : index;
  };
  return [...byOwner.entries()]
    .map(([owner, rules]) => ({
      owner,
      name: ownerName(owner),
      rules,
      allowed: rules.filter((rule) => audienceReachesAnyone(rule.audience)).length,
    }))
    .sort((a, b) => rank(a.owner) - rank(b.owner) || a.name.localeCompare(b.name));
}

const oddModel =
  /(preview|exp\b|-exp|beta|latest|audio|search|realtime|transcribe|tts|codex|oss|instruct|vision|image)/i;

function versionOf(modelId: string): number[] {
  return (modelId.match(/\d+(\.\d+)?/g) ?? []).flatMap((part) => part.split(".").map(Number));
}

function newer(a: string, b: string): number {
  const left = versionOf(a);
  const right = versionOf(b);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function pick(candidates: CompanyModelRule[], preference: (rule: CompanyModelRule) => number) {
  return [...candidates].sort(
    (a, b) =>
      preference(a) - preference(b) ||
      newer(b.modelId ?? "", a.modelId ?? "") ||
      (a.price?.outputMicrosPerMillion ?? 0) - (b.price?.outputMicrosPerMillion ?? 0),
  )[0];
}

export function suggestedModels(rows: readonly CompanyModelRule[], limit = 3): CompanyModelRule[] {
  const usable = rows.filter(
    (rule) =>
      rule.kind === "model" &&
      rule.price !== null &&
      rule.modelId !== null &&
      ruleModelKind(rule) === "chat" &&
      !oddModel.test(rule.modelId),
  );
  const picks: CompanyModelRule[] = [];
  for (const owner of mainOwners) {
    const own = usable.filter((rule) => ruleOwner(rule) === owner);
    const fast = own.filter((rule) => modelTier(rule.modelId ?? "") === "fast");
    const strong = own.filter((rule) => modelTier(rule.modelId ?? "") !== "fast");
    const strongPick = pick(strong, (rule) => {
      const tier = modelTier(rule.modelId ?? "");
      return tier === "balanced" ? 0 : tier === null ? 1 : 2;
    });
    const cheapPick = pick(fast, () => 0);
    for (const rule of [strongPick, cheapPick]) if (rule) picks.push(rule);
  }
  return picks.slice(0, limit);
}
