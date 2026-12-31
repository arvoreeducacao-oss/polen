import { describe, expect, it } from "vitest";
import type { Connection, ModelOption } from "@polen/shared";
import { groupByEngine, selectionInfo } from "./engines.tsx";

function connection(id: string, patch: Partial<Connection>): Connection {
  return {
    id,
    provider: "anthropic",
    kind: "api_key",
    label: id,
    baseUrl: null,
    account: null,
    status: "ready",
    errorCode: null,
    limitResetsAt: null,
    usageWindow: null,
    position: 0,
    hasKey: true,
    createdAt: "2026-11-26T00:00:00.000Z",
    ...patch,
  } as Connection;
}

function option(connectionId: string, modelId: string): ModelOption {
  return {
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
  } as ModelOption;
}

describe("who works, by engine", () => {
  const connections = [
    connection("company-con_anthropic", {
      kind: "company",
      label: "Northwind",
      engines: ["moss_agent", "claude_code"],
    }),
    connection("con_plan", { provider: "claude_code", kind: "plan", label: "Claude plan" }),
  ];
  const models = [option("company-con_anthropic", "claude-sonnet-5-5"), option("con_plan", "claude-opus-5-5")];

  it("lists a company model under every engine the company allows", () => {
    const groups = groupByEngine(models, connections);
    const ids = (engine: string) =>
      groups.find((group) => group.engine === engine)?.options.map((item) => item.option.connectionId);
    expect(ids("claude_code")).toEqual(["company-con_anthropic", "con_plan"]);
    expect(ids("moss_agent")).toEqual(["company-con_anthropic"]);
    expect(ids("codex")).toEqual([]);
  });

  it("finds the chosen model under the chosen engine", () => {
    const groups = groupByEngine(models, connections);
    const selection = { connectionId: "company-con_anthropic", modelId: "claude-sonnet-5-5" };
    expect(selectionInfo(groups, selection, "moss_agent")?.engine).toBe("moss_agent");
    expect(selectionInfo(groups, selection, "claude_code")?.engine).toBe("claude_code");
    expect(selectionInfo(groups, selection)?.engine).toBe("claude_code");
  });
});
