import { describe, expect, it } from "vitest";
import type { AiJobs, ModelOption } from "@polen/shared";
import { chosenChatModel } from "./chat-model.ts";

const model = (connectionId: string, modelId: string): ModelOption => ({
  connectionId,
  provider: "anthropic",
  modelId,
  label: modelId,
  contextTokens: null,
  inputPerMillionUsd: null,
  outputPerMillionUsd: null,
  efforts: [],
  defaultEffort: null,
  supportsImages: false,
  supportsTools: true,
  recommended: false,
});

const jobs = (chat: AiJobs["chat"]): AiJobs => ({
  chat,
  code: null,
  research: null,
  voice: null,
  background: null,
  titles: null,
});

describe("chosenChatModel", () => {
  const models = [model("con_plan", "claude-opus-5-5"), model("con_plan", "claude-haiku-5-5")];

  it("uses the model picked for chats", () => {
    expect(chosenChatModel(models, jobs({ connectionId: "con_plan", modelId: "claude-haiku-5-5" }))).toEqual({
      connectionId: "con_plan",
      modelId: "claude-haiku-5-5",
    });
  });

  it("falls back when chats are on automatic or the model is gone", () => {
    expect(chosenChatModel(models, jobs(null))).toBeNull();
    expect(chosenChatModel(models, jobs({ connectionId: "con_old", modelId: "gpt-5" }))).toBeNull();
    expect(chosenChatModel(models, undefined)).toBeNull();
  });
});
