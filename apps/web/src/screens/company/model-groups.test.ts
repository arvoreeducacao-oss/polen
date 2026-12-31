import { describe, expect, it } from "vitest";
import type { CompanyModelRule } from "@polen/shared";
import { costTier, groupRules, ownerName, suggestedModels, visibleRules } from "./model-groups.ts";

const nobody: CompanyModelRule["audience"] = { everyone: false, groupIds: [] };

function rule(modelId: string, output: number | null, extra: Partial<CompanyModelRule> = {}): CompanyModelRule {
  return {
    key: `model:con-gateway:${modelId}`,
    kind: "model",
    provider: "vercel",
    connectionId: "con-gateway",
    modelId,
    label: modelId,
    costly: false,
    audience: nobody,
    price: output === null ? null : { inputMicrosPerMillion: output / 5, outputMicrosPerMillion: output },
    knownPrice: null,
    ...extra,
  };
}

describe("cost tier", () => {
  it("reads the output price per million", () => {
    expect(costTier(rule("a", 500_000).price)).toBe(1);
    expect(costTier(rule("b", 10_000_000).price)).toBe(2);
    expect(costTier(rule("c", 30_000_000).price)).toBe(3);
    expect(costTier(null)).toBeNull();
  });
});

describe("visible rules", () => {
  const rows = [
    rule("anthropic/claude-haiku-5.5", 500_000, { label: "Claude Haiku 5.5", modelKind: "chat" }),
    rule("alibaba/qwen3-embedding-4b", null, { modelKind: "embedding" }),
    rule("anthropic/claude-haiku-5.5-batch", null),
    rule("google/imagen-4", null),
  ];

  it("shows only chat models unless asked for all", () => {
    expect(visibleRules(rows, { query: "", showAll: false }).map((row) => row.modelId)).toEqual([
      "anthropic/claude-haiku-5.5",
    ]);
    expect(visibleRules(rows, { query: "", showAll: true })).toHaveLength(4);
  });

  it("finds a model by name, id or provider", () => {
    expect(visibleRules(rows, { query: "haiku", showAll: false })).toHaveLength(1);
    expect(visibleRules(rows, { query: "Anthropic", showAll: true })).toHaveLength(2);
    expect(visibleRules(rows, { query: "nothing", showAll: true })).toEqual([]);
  });
});

describe("groups", () => {
  it("puts Anthropic, OpenAI and Google first, then the rest by name, and counts what is allowed", () => {
    const groups = groupRules([
      rule("mistral/mistral-large", 6_000_000),
      rule("openai/gpt-5.5", 30_000_000),
      rule("alibaba/qwen3.5-plus", 2_400_000),
      rule("anthropic/claude-sonnet-5.5", 10_000_000, { audience: { everyone: true } }),
    ]);
    expect(groups.map((group) => [group.name, group.allowed])).toEqual([
      ["Anthropic", 1],
      ["OpenAI", 0],
      ["Alibaba", 0],
      ["Mistral", 0],
    ]);
  });

  it("uses the provider for direct connections and for Claude Code and Codex", () => {
    const direct = rule("claude-sonnet-5-5", 10_000_000, { provider: "anthropic" });
    const engine: CompanyModelRule = {
      ...direct,
      key: "engine:codex",
      kind: "engine",
      provider: "openai",
      modelId: null,
    };
    expect(groupRules([direct, engine]).map((group) => group.owner)).toEqual(["anthropic", "openai"]);
    expect(ownerName("moonshotai")).toBe("Moonshot AI");
    expect(ownerName("acme")).toBe("Acme");
  });
});

describe("suggested models", () => {
  it("picks a strong and a cheap model from the first main provider, then a strong one from the next", () => {
    const rows = [
      rule("anthropic/claude-haiku-4.5", 5_000_000),
      rule("anthropic/claude-haiku-5.5", 500_000),
      rule("anthropic/claude-sonnet-5.5", 10_000_000),
      rule("anthropic/claude-opus-5", 25_000_000),
      rule("anthropic/claude-sonnet-5.5-batch", 5_000_000),
      rule("openai/gpt-5.5", 30_000_000),
      rule("openai/gpt-5.5-mini", 2_000_000),
      rule("openai/gpt-5.5-preview", 30_000_000),
      rule("alibaba/qwen3.5-plus", 2_400_000),
      rule("anthropic/claude-sonnet-6", null),
    ];
    expect(suggestedModels(rows).map((row) => row.modelId)).toEqual([
      "anthropic/claude-sonnet-5.5",
      "anthropic/claude-haiku-5.5",
      "openai/gpt-5.5",
    ]);
  });

  it("suggests nothing without a priced chat model from a main provider", () => {
    expect(
      suggestedModels([rule("alibaba/qwen3.5-plus", 2_400_000), rule("anthropic/claude-sonnet-5.5", null)]),
    ).toEqual([]);
  });
});
