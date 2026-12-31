import { describe, expect, it } from "vitest";
import type { CodeEngine, Connection, ModelOption } from "@polen/shared";
import { codeLimitFallbacks } from "./limit.ts";

function connection(
  id: string,
  provider: Connection["provider"],
  kind: Connection["kind"],
  engines?: CodeEngine[],
): Connection {
  return {
    id,
    provider,
    kind,
    label: id,
    baseUrl: null,
    account: null,
    status: "ready",
    errorCode: null,
    limitResetsAt: null,
    usageWindow: null,
    position: 0,
    hasKey: true,
    createdAt: "2026-11-01T00:00:00Z",
    ...(engines ? { engines } : {}),
  };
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
  };
}

describe("codeLimitFallbacks", () => {
  const plan = connection("plan", "claude_code", "plan");
  const codexPlan = connection("codex", "codex", "plan");
  const company = connection("org:gateway", "vercel", "company", ["claude_code", "moss_agent"]);
  const models = [option("plan", "opus"), option("codex", "gpt-5.5"), option("org:gateway", "sonnet")];

  it("offers the next AI that can work in the folder, with the engine it runs on", () => {
    const offered = codeLimitFallbacks(models, [plan, codexPlan, company], "plan", () => true);
    expect(offered.map((item) => [item.option.modelId, item.engine])).toEqual([
      ["gpt-5.5", "codex"],
      ["sonnet", "claude_code"],
    ]);
  });

  it("skips engines this build or the company does not allow", () => {
    const offered = codeLimitFallbacks(models, [plan, codexPlan, company], "plan", (engine) => engine === "moss_agent");
    expect(offered.map((item) => [item.option.modelId, item.engine])).toEqual([["sonnet", "moss_agent"]]);
  });
});
