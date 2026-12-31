import { describe, expect, it } from "vitest";
import type { ModelOption } from "@polen/shared";
import { chosenModel, sameModel, withComparison, withModel } from "./pick-model.ts";

function option(connectionId: string, modelId: string, efforts: ModelOption["efforts"] = []): ModelOption {
  return {
    connectionId,
    provider: "anthropic",
    modelId,
    label: modelId,
    contextTokens: null,
    inputPerMillionUsd: null,
    outputPerMillionUsd: null,
    efforts,
    defaultEffort: null,
    supportsImages: true,
    supportsTools: true,
    recommended: true,
  };
}

const strong = option("conn_1", "strong", ["low", "high"]);
const quick = option("conn_1", "quick", ["low"]);
const elsewhere = option("conn_2", "strong");
const picked = { model: { connectionId: "conn_1", modelId: "strong" }, effort: "high", compareWith: null } as const;

describe("sameModel", () => {
  it("needs the same model on the same connection", () => {
    expect(sameModel(strong, picked.model)).toBe(true);
    expect(sameModel(elsewhere, picked.model)).toBe(false);
    expect(sameModel(null, null)).toBe(false);
  });
});

describe("withModel", () => {
  it("keeps the thinking the new model also has", () => {
    expect(withModel({ ...picked, effort: "low" }, quick)).toEqual({
      model: { connectionId: "conn_1", modelId: "quick" },
      effort: "low",
      compareWith: null,
    });
  });

  it("drops the thinking the new model does not have", () => {
    expect(withModel(picked, quick).effort).toBeNull();
  });
});

describe("withComparison", () => {
  it("adds the second model and leaves the first one alone", () => {
    expect(withComparison(picked, elsewhere)).toEqual({
      ...picked,
      compareWith: { connectionId: "conn_2", modelId: "strong" },
    });
  });
});

describe("chosenModel", () => {
  it("finds the model on its own connection", () => {
    expect(chosenModel([elsewhere, strong], picked.model)).toBe(strong);
    expect(chosenModel([quick], picked.model)).toBeUndefined();
    expect(chosenModel([quick], null)).toBeUndefined();
  });
});
