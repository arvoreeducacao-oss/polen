import { describe, expect, it } from "vitest";
import { outputTokensPerImage, outputTokensWhenUnbounded, worstCaseUsage } from "./meter.ts";
import { affordableOutputTokens, outputField, remainingMicros, requestedChoices, withOutputCap } from "./output-cap.ts";
import { meterPrice } from "./usage.ts";

const limit = { limitMicros: 5000, source: "default" as const, groupId: null, groupTotalMicros: null };
const price = { inputMicrosPerMillion: 1_000_000, outputMicrosPerMillion: 10_000_000 };

describe("the output cap", () => {
  it("takes what is left of the tighter of the person's and the group's limits", () => {
    expect(remainingMicros(limit, { personSpent: 1000, groupSpent: 0, state: "ok" })).toBe(4000);
    expect(
      remainingMicros(
        { ...limit, groupId: "group-sales-01", groupTotalMicros: 9000 },
        { personSpent: 1000, groupSpent: 8000, state: "ok" },
      ),
    ).toBe(1000);
    expect(remainingMicros({ ...limit, limitMicros: null }, { personSpent: 1000, groupSpent: 0, state: "ok" })).toBe(
      null,
    );
    expect(remainingMicros(limit, { personSpent: 7000, groupSpent: 0, state: "blocked" })).toBe(0);
  });

  it("turns what is left into output tokens at the model's output price", () => {
    const flat = meterPrice(price, undefined);
    expect(affordableOutputTokens(4000, flat, 100)).toBe(400);
    expect(affordableOutputTokens(5, flat, 100)).toBe(0);
    expect(affordableOutputTokens(null, flat, 100)).toBeNull();
    expect(affordableOutputTokens(4000, null, 100)).toBeNull();
    expect(
      affordableOutputTokens(4000, meterPrice({ ...price, outputMicrosPerMillion: 0 }, undefined), 100),
    ).toBeNull();
  });

  it("uses the output price of the tier the prompt falls in", () => {
    const tiered = meterPrice(
      { inputMicrosPerMillion: 100_000, outputMicrosPerMillion: 500_000 },
      {
        id: "northwind/tiered",
        label: "Tiered",
        price: { inputMicrosPerMillion: 100_000, outputMicrosPerMillion: 500_000 },
        rates: [
          {
            fromPromptTokens: 0,
            inputMicrosPerMillion: 100_000,
            outputMicrosPerMillion: 500_000,
            cacheReadMicrosPerMillion: null,
            cacheWriteMicrosPerMillion: null,
          },
          {
            fromPromptTokens: 100_001,
            inputMicrosPerMillion: 500_000,
            outputMicrosPerMillion: 2_500_000,
            cacheReadMicrosPerMillion: null,
            cacheWriteMicrosPerMillion: null,
          },
        ],
      },
    );
    expect(affordableOutputTokens(5000, tiered, 50_000)).toBe(10_000);
    expect(affordableOutputTokens(5000, tiered, 150_000)).toBe(2_000);
  });

  it("writes the field each surface reads for the answer's maximum", () => {
    expect(outputField("/v1/messages", "anthropic", { max_tokens: 10 })).toBe("max_tokens");
    expect(outputField("/v1/responses", "openai", {})).toBe("max_output_tokens");
    expect(outputField("/v1/chat/completions", "openai", {})).toBe("max_completion_tokens");
    expect(outputField("/v1/chat/completions", "custom", {})).toBe("max_tokens");
    expect(outputField("/v1/chat/completions", "openai", { max_tokens: 50 })).toBe("max_tokens");
    expect(outputField("/v1/images/generations", "openai", {})).toBeNull();
    expect(outputField("/v1/messages", "anthropic", null)).toBeNull();
  });

  it("lowers a larger maximum, keeps a smaller one, and adds one whenever the limit is below the unbounded answer", () => {
    expect(withOutputCap({ max_tokens: 8000 }, "max_tokens", 400)).toEqual({ max_tokens: 400 });
    const small = { max_tokens: 10 };
    expect(withOutputCap(small, "max_tokens", 400)).toBe(small);
    expect(withOutputCap({ model: "gpt-5.5" }, "max_completion_tokens", 400)).toEqual({
      model: "gpt-5.5",
      max_completion_tokens: 400,
    });
    expect(withOutputCap({ model: "gpt-5.5" }, "max_completion_tokens", 50_000)).toEqual({
      model: "gpt-5.5",
      max_completion_tokens: 50_000,
    });
    const open = { model: "gpt-5.5" };
    expect(withOutputCap(open, "max_completion_tokens", outputTokensWhenUnbounded)).toBe(open);
  });

  it("lowers every maximum the request names, whatever its type", () => {
    expect(withOutputCap({ max_completion_tokens: 10, max_tokens: 900_000 }, "max_completion_tokens", 400)).toEqual({
      max_completion_tokens: 10,
      max_tokens: 400,
    });
    expect(withOutputCap({ max_tokens: "900000" }, "max_completion_tokens", 400)).toEqual({
      max_tokens: 400,
      max_completion_tokens: 400,
    });
    expect(withOutputCap({ max_tokens: null }, "max_tokens", 1_000_000)).toEqual({
      max_tokens: outputTokensWhenUnbounded,
    });
  });

  it("counts every choice the request asks for", () => {
    expect(requestedChoices({ n: 4 })).toBe(4);
    expect(requestedChoices({ n: "4" })).toBe(1);
    expect(requestedChoices({ n: 0 })).toBe(1);
    expect(requestedChoices(null)).toBe(1);
    expect(requestedChoices({ n: 1e300 })).toBe(1000);
  });

  it("prices a call at the most it could cost", () => {
    expect(worstCaseUsage("/v1/messages", { max_tokens: 2000 }, 4001)).toEqual({
      inputTokens: 1001,
      outputTokens: 2000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    expect(
      worstCaseUsage("/v1/chat/completions", { n: 4, max_tokens: 50, max_completion_tokens: 300 }, 8),
    ).toMatchObject({ inputTokens: 2, outputTokens: 1200 });
    expect(worstCaseUsage("/v1/responses", { max_tokens: 1 }, 0)).toMatchObject({
      outputTokens: outputTokensWhenUnbounded,
    });
    expect(worstCaseUsage("/v1/images/generations", { n: 3, max_tokens: 1 }, 0)).toMatchObject({
      outputTokens: 3 * outputTokensPerImage,
    });
    expect(worstCaseUsage("/v1/audio/transcriptions", null, 1_000_000)).toMatchObject({
      inputTokens: 250_000,
      outputTokens: outputTokensWhenUnbounded,
    });
    const absurd = worstCaseUsage("/v1/chat/completions", { n: 1e300, max_tokens: 1e300 }, 0);
    expect(Number.isSafeInteger((absurd.outputTokens * 1_000_000_000) / 1_000_000)).toBe(true);
  });
});
