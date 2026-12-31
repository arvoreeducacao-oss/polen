import { describe, expect, it } from "vitest";
import type { Connection, ModelOption } from "@polen/shared";
import { newChatModel } from "./new-chat-model.ts";

function model(connectionId: string, modelId: string, label: string, recommended = false): ModelOption {
  return {
    connectionId,
    provider: "anthropic",
    modelId,
    label,
    contextTokens: null,
    inputPerMillionUsd: null,
    outputPerMillionUsd: null,
    efforts: [],
    defaultEffort: null,
    supportsImages: true,
    supportsTools: true,
    recommended,
  };
}

const models = [
  model("con_plan", "claude-sonnet-5-5", "Sonnet 5.5"),
  model("con_plan", "claude-opus-5-5", "Opus 5.5", true),
  model("con_key", "gpt-5.5", "GPT-5.5", true),
];

function connections(planStatus: Connection["status"] = "ready"): Pick<Connection, "id" | "status">[] {
  return [
    { id: "con_plan", status: planStatus },
    { id: "con_key", status: "ready" },
  ];
}

const sonnet = { connectionId: "con_plan", modelId: "claude-sonnet-5-5" };

describe("model of a new chat", () => {
  it("opens with the last model the person used", () => {
    expect(newChatModel({ remembered: sonnet, chatJob: null, connections: connections(), models })).toEqual({
      selection: sonnet,
      replaced: null,
    });
  });

  it("moves to the next in the fallback order when the last one hit its limit, and says so", () => {
    expect(newChatModel({ remembered: sonnet, chatJob: null, connections: connections("limited"), models })).toEqual({
      selection: { connectionId: "con_key", modelId: "gpt-5.5" },
      replaced: { ...sonnet, label: "Sonnet 5.5", reason: "limited" },
    });
  });

  it("says the last model is gone when its connection or the model itself was removed", () => {
    const removed = newChatModel({
      remembered: { connectionId: "con_gone", modelId: "claude-sonnet-5-5" },
      chatJob: null,
      connections: connections(),
      models,
    });
    expect(removed.replaced).toMatchObject({ reason: "unavailable", label: "claude-sonnet-5-5" });
    expect(removed.selection).toEqual({ connectionId: "con_plan", modelId: "claude-opus-5-5" });
    const takenAway = newChatModel({
      remembered: { connectionId: "con_key", modelId: "gpt-5.4" },
      chatJob: null,
      connections: connections(),
      models,
    });
    expect(takenAway).toMatchObject({
      selection: { connectionId: "con_plan", modelId: "claude-opus-5-5" },
      replaced: { reason: "unavailable" },
    });
  });

  it("prefers the chat model chosen in settings when it has to move", () => {
    expect(
      newChatModel({
        remembered: sonnet,
        chatJob: { connectionId: "con_key", modelId: "gpt-5.5" },
        connections: connections("limited"),
        models,
      }).selection,
    ).toEqual({ connectionId: "con_key", modelId: "gpt-5.5" });
  });

  it("uses the chat model from settings, then the recommended one, when nothing was used yet", () => {
    const chatJob = { connectionId: "con_key", modelId: "gpt-5.5" };
    expect(newChatModel({ remembered: null, chatJob, connections: connections(), models })).toEqual({
      selection: chatJob,
      replaced: null,
    });
    expect(newChatModel({ remembered: null, chatJob: null, connections: connections(), models })).toEqual({
      selection: { connectionId: "con_plan", modelId: "claude-opus-5-5" },
      replaced: null,
    });
  });

  it("keeps Auto, and has nothing to open without models", () => {
    const auto = { connectionId: "auto", modelId: "auto" };
    expect(newChatModel({ remembered: auto, chatJob: null, connections: connections(), models }).selection).toEqual(
      auto,
    );
    expect(newChatModel({ remembered: sonnet, chatJob: null, connections: [], models: [] })).toEqual({
      selection: null,
      replaced: null,
    });
  });
});
