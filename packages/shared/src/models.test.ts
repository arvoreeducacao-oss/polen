import { describe, expect, it } from "vitest";
import {
  anthropicModelBehindGateway,
  anthropicModels,
  listPrice,
  modelDisplayName,
  modelOwner,
  reasoningEfforts,
} from "./models.ts";

describe("Anthropic models behind a gateway", () => {
  it("finds the Anthropic model a gateway id names, with dots or dashes", () => {
    expect(anthropicModelBehindGateway("vercel", "anthropic/claude-haiku-5.5")?.modelId).toBe("claude-haiku-5-5");
    expect(anthropicModelBehindGateway("openrouter", "anthropic/claude-opus-5-5")?.supportsImages).toBe(true);
  });

  it("knows nothing for other providers, other owners or unknown models", () => {
    expect(anthropicModelBehindGateway("custom", "anthropic/claude-haiku-5.5")).toBeNull();
    expect(anthropicModelBehindGateway("anthropic", "claude-haiku-5-5")).toBeNull();
    expect(anthropicModelBehindGateway("vercel", "openai/gpt-5.5")).toBeNull();
    expect(anthropicModelBehindGateway("vercel", "anthropic/northwind-large")).toBeNull();
  });
});

describe("list prices", () => {
  it("knows the direct price of Anthropic, OpenAI and Google models", () => {
    expect(listPrice("anthropic", "claude-sonnet-5-5")).toEqual({
      inputPerMillionUsd: 2,
      outputPerMillionUsd: 10,
      tiered: false,
    });
    expect(listPrice("openai", "gpt-5.5")).toMatchObject({ inputPerMillionUsd: 5, outputPerMillionUsd: 30 });
    expect(listPrice("google", "models/gemini-2.5-flash")).toMatchObject({ outputPerMillionUsd: 2.5 });
  });

  it("reads aliases and dated snapshots, and marks tiered prices", () => {
    expect(listPrice("anthropic", "haiku")).toMatchObject({ outputPerMillionUsd: 0.5, tiered: true });
    expect(listPrice("anthropic", "claude-haiku-4-5-20251001")).toMatchObject({ outputPerMillionUsd: 5 });
    expect(listPrice("openai", "gpt-4o-2024-08-06")).toMatchObject({ outputPerMillionUsd: 10 });
  });

  it("knows nothing for gateways, own endpoints, plans or odd ids", () => {
    expect(listPrice("vercel", "anthropic/claude-sonnet-5.5")).toBeNull();
    expect(listPrice("custom", "gpt-5.5")).toBeNull();
    expect(listPrice("claude_code", "claude-sonnet-5-5")).toBeNull();
    expect(listPrice("openai", "constructor")).toBeNull();
    expect(listPrice("openai", "northwind-large")).toBeNull();
  });

  it("agrees with the price of every model Pólen knows in detail", () => {
    for (const model of anthropicModels) {
      expect(listPrice("anthropic", model.modelId)).toMatchObject({
        inputPerMillionUsd: model.inputPerMillionUsd,
        outputPerMillionUsd: model.outputPerMillionUsd,
      });
    }
  });
});

describe("model display names", () => {
  it("turns a raw gateway or API id into the name people know", () => {
    expect(modelDisplayName("anthropic/claude-haiku-5.5", "anthropic/claude-haiku-5.5")).toBe("Claude Haiku 5.5");
    expect(modelDisplayName(null, "claude-sonnet-5-5")).toBe("Claude Sonnet 5.5");
    expect(modelDisplayName(null, "claude-haiku-4-5-20251001")).toBe("Claude Haiku 4.5");
    expect(modelDisplayName(null, "openai/gpt-5.5-mini")).toBe("GPT-5.5 mini");
    expect(modelDisplayName(null, "google/gemini-3.1-flash-lite")).toBe("Gemini 3.1 Flash Lite");
    expect(modelDisplayName(null, "alibaba/qwen3-coder-30b-a3b")).toBe("Qwen3 Coder 30B A3B");
    expect(modelDisplayName(null, "openai/o4-mini")).toBe("o4 mini");
  });

  it("keeps a name that is already friendly, without the provider prefix some lists add", () => {
    expect(modelDisplayName("Claude Haiku 5.5", "anthropic/claude-haiku-5.5")).toBe("Claude Haiku 5.5");
    expect(modelDisplayName("Anthropic: Claude Haiku 4.5", "anthropic/claude-haiku-4.5")).toBe("Claude Haiku 4.5");
    expect(modelDisplayName("Opus 5.5", "claude-opus-5-5")).toBe("Opus 5.5");
    expect(modelDisplayName("  ", "northwind-large")).toBe("Northwind Large");
  });

  it("reads the provider out of a gateway id", () => {
    expect(modelOwner("anthropic/claude-haiku-5.5")).toBe("anthropic");
    expect(modelOwner("claude-haiku-5-5")).toBeNull();
  });
});

describe("reasoning efforts", () => {
  it("knows which models think, direct and behind a gateway", () => {
    expect(reasoningEfforts("anthropic", "claude-sonnet-5-5")).toContain("xhigh");
    expect(reasoningEfforts("vercel", "anthropic/claude-haiku-5.5")).toContain("high");
    expect(reasoningEfforts("openrouter", "openai/gpt-5.5")).toEqual(["low", "medium", "high"]);
    expect(reasoningEfforts("vercel", "google/gemini-3-pro")).toEqual(["low", "medium", "high"]);
    expect(reasoningEfforts("openai", "gpt-5.5")).toEqual(["low", "medium", "high"]);
    expect(reasoningEfforts("google", "models/gemini-2.5-flash")).toEqual(["low", "medium", "high"]);
  });

  it("knows nothing for models that do not think or that it cannot tell", () => {
    expect(reasoningEfforts("openai", "gpt-4o")).toEqual([]);
    expect(reasoningEfforts("vercel", "mistral/mistral-large")).toEqual([]);
    expect(reasoningEfforts("ollama", "qwen3:8b")).toEqual([]);
    expect(reasoningEfforts("custom", "openai/gpt-5.5")).toEqual([]);
  });
});
