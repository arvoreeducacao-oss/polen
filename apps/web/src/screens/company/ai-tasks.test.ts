import { describe, expect, it } from "vitest";
import type { CompanyModelRule } from "@polen/shared";
import { aiTaskRows, automaticChoice, chatModelGroups, choiceModel, choiceValue } from "./ai-tasks.ts";

function rule(connectionId: string, modelId: string, extra: Partial<CompanyModelRule> = {}): CompanyModelRule {
  return {
    key: `model:${connectionId}:${modelId}`,
    kind: "model",
    provider: "anthropic",
    connectionId,
    modelId,
    label: modelId,
    costly: false,
    audience: { everyone: true },
    price: null,
    knownPrice: null,
    ...extra,
  };
}

describe("choiceValue and choiceModel", () => {
  it("round-trips a model, even one whose id has a colon", () => {
    const model = { connectionId: "northwind01", modelId: "llama3:70b" };
    expect(choiceModel(choiceValue(model))).toEqual(model);
  });

  it("reads Automatic as no choice", () => {
    expect(choiceValue(undefined)).toBe(automaticChoice);
    expect(choiceModel(automaticChoice)).toBeNull();
  });
});

describe("chatModelGroups", () => {
  it("offers only chat models, grouped by connection in the table's order", () => {
    const groups = chatModelGroups([
      rule("northwind01", "claude-opus-5-5", { label: "Opus 5.5", modelKind: "chat" }),
      rule("northwind02", "gpt-5.5", { label: "GPT-5.5" }),
      rule("northwind01", "voyage-3", { label: "Voyage 3", modelKind: "embedding" }),
      rule("northwind02", "text-embedding-3-small", { label: "Embedding" }),
      { ...rule("northwind01", "x"), kind: "engine", connectionId: null, modelId: null, label: "Claude Code" },
    ]);
    expect(groups).toEqual([
      { connectionId: "northwind01", models: [{ value: "northwind01:claude-opus-5-5", label: "Opus 5.5" }] },
      { connectionId: "northwind02", models: [{ value: "northwind02:gpt-5.5", label: "GPT-5.5" }] },
    ]);
  });
});

describe("aiTaskRows", () => {
  it("lists every kind with its default tier and the company's choice", () => {
    const rows = aiTaskRows({ slides_design: { connectionId: "northwind01", modelId: "claude-sonnet-5-5" } });
    expect(rows.map((row) => [row.kind, row.tier, row.value])).toEqual([
      ["quick", "fast", automaticChoice],
      ["writing", "balanced", automaticChoice],
      ["analysis", "capable", automaticChoice],
      ["slides_design", "capable", "northwind01:claude-sonnet-5-5"],
      ["code", "capable", automaticChoice],
      ["research", "balanced", automaticChoice],
      ["reading", "balanced", automaticChoice],
      ["voice", "fast", automaticChoice],
    ]);
  });
});
