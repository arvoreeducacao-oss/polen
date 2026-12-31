import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { describe, expect, it } from "vitest";
import { mapAnthropicError } from "./anthropic.ts";
import { mapOpenAiError } from "./openai-compatible.ts";
import { requestTooLarge } from "./types.ts";

describe("a request too large for the model", () => {
  it("is recognized by a 413 or by a 400 that says the prompt is too long", () => {
    expect(requestTooLarge(413, "")).toBe(true);
    expect(requestTooLarge(400, "prompt is too long: 1203311 tokens > 1000000 maximum")).toBe(true);
    expect(requestTooLarge(400, "This model's maximum context length is 128000 tokens")).toBe(true);
    expect(requestTooLarge(400, "messages.0.content: field required")).toBe(false);
    expect(requestTooLarge(500, "prompt is too long")).toBe(false);
  });

  it("becomes too_large from an OpenAI-compatible gateway", () => {
    const tooLong = OpenAI.APIError.generate(
      400,
      { error: { message: "prompt is too long" } },
      undefined,
      new Headers(),
    );
    const tooBig = OpenAI.APIError.generate(413, { error: "invalid" }, undefined, new Headers());
    const other = OpenAI.APIError.generate(400, { error: { message: "unknown field" } }, undefined, new Headers());
    expect(mapOpenAiError(tooLong, undefined).code).toBe("too_large");
    expect(mapOpenAiError(tooBig, undefined).code).toBe("too_large");
    expect(mapOpenAiError(other, undefined).code).toBe("bad_request");
  });

  it("becomes too_large from Anthropic", () => {
    const tooLong = Anthropic.APIError.generate(
      400,
      {
        type: "error",
        error: { type: "invalid_request_error", message: "prompt is too long: 1203311 tokens > 1000000 maximum" },
      },
      undefined,
      new Headers(),
    );
    const credit = Anthropic.APIError.generate(
      400,
      { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low" } },
      undefined,
      new Headers(),
    );
    expect(mapAnthropicError(tooLong, undefined).code).toBe("too_large");
    expect(mapAnthropicError(credit, undefined).code).toBe("no_credit");
  });
});
