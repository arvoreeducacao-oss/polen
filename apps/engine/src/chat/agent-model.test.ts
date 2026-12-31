import { describe, expect, it } from "vitest";
import { companyConnectionId } from "../company/adapter.ts";
import { agentChatModel } from "./agent-model.ts";

const gateway = companyConnectionId("conn_northwind_gateway");
const models = [
  { connectionId: gateway, modelId: "alibaba/qwen-3-14b" },
  { connectionId: gateway, modelId: "openai/gpt-6.1-terra" },
];

describe("the model of a company agent", () => {
  it("uses the model the admin picked when the agent's computer has it", () => {
    expect(
      agentChatModel(
        { agentModel: { connectionId: "conn_northwind_gateway", modelId: "openai/gpt-6.1-terra" } },
        models,
      ),
    ).toEqual({ connectionId: gateway, modelId: "openai/gpt-6.1-terra" });
  });

  it("leaves the choice to the usual order when the picked model cannot hold an agent's prompt", () => {
    expect(
      agentChatModel({ agentModel: { connectionId: "conn_northwind_gateway", modelId: "alibaba/qwen-3-14b" } }, [
        { connectionId: gateway, modelId: "alibaba/qwen-3-14b", contextTokens: 40_960 },
      ]),
    ).toBeNull();
  });

  it("answers on Auto when the company agent has no model picked or its pick does not fit", () => {
    expect(agentChatModel({ agentModel: null, autonomous: true }, models)).toEqual({
      connectionId: "auto",
      modelId: "auto",
    });
    expect(
      agentChatModel(
        { agentModel: { connectionId: "conn_northwind_gateway", modelId: "alibaba/qwen-3-14b" }, autonomous: true },
        [{ connectionId: gateway, modelId: "alibaba/qwen-3-14b", contextTokens: 40_960 }],
      ),
    ).toEqual({ connectionId: "auto", modelId: "auto" });
  });

  it("leaves the choice to the usual order without a picked model, or when the computer does not have it", () => {
    expect(agentChatModel(null, models)).toBeNull();
    expect(agentChatModel({ agentModel: null }, models)).toBeNull();
    expect(agentChatModel({}, models)).toBeNull();
    expect(
      agentChatModel({ agentModel: { connectionId: "conn_northwind_gateway", modelId: "openai/gpt-0" } }, models),
    ).toBeNull();
  });
});
