import { describe, expect, it } from "vitest";
import type { CompanyConnection, CompanyModelRule, CompanySpendLimit } from "@polen/shared";
import { nextSetupStep, setupSteps } from "./setup.ts";

const connection: CompanyConnection = {
  id: "con-anthropic",
  provider: "anthropic",
  label: "Anthropic",
  baseUrl: null,
  addedAt: "2026-11-03T13:10:00.000Z",
  addedBy: { id: "per-davirocha", name: "Davi Rocha" },
  keyReplacedAt: null,
  audience: { everyone: true },
  models: [{ id: "claude-sonnet-5-5", label: "Sonnet 5.5" }],
  monthSpendMicros: 0,
  status: "working",
  failure: null,
};

const rule = (kind: CompanyModelRule["kind"], audience: CompanyModelRule["audience"]): CompanyModelRule => ({
  key: `${kind}:sonnet`,
  kind,
  provider: "anthropic",
  connectionId: "con-anthropic",
  modelId: "claude-sonnet-5-5",
  label: "Sonnet 5.5",
  costly: false,
  audience,
  price: { inputMicrosPerMillion: 3_000_000, outputMicrosPerMillion: 15_000_000 },
  knownPrice: null,
});

const limit = (perPersonMicros: number | null): CompanySpendLimit => ({
  subject: { kind: "default" },
  name: null,
  perPersonMicros,
  totalMicros: null,
  monthSpendMicros: 0,
});

const nobody: CompanyModelRule["audience"] = { everyone: false, groupIds: [] };

describe("setupSteps", () => {
  it("has nothing done for a new company", () => {
    const steps = setupSteps({ connections: [], rules: [], limits: [] });
    expect(steps.map((step) => step.done)).toEqual([false, false, false]);
    expect(nextSetupStep(steps)).toBe("key");
  });

  it("asks for the models once a key is in", () => {
    const steps = setupSteps({ connections: [connection], rules: [rule("model", nobody)], limits: [limit(null)] });
    expect(steps.map((step) => step.done)).toEqual([true, false, false]);
    expect(nextSetupStep(steps)).toBe("models");
  });

  it("counts a model given to a group, but not Claude Code or Codex alone", () => {
    const engine = setupSteps({ connections: [connection], rules: [rule("engine", { everyone: true })], limits: [] });
    expect(engine[1]?.done).toBe(false);
    const group = setupSteps({
      connections: [connection],
      rules: [rule("model", { everyone: false, groupIds: ["grp-engineering"] })],
      limits: [],
    });
    expect(group[1]?.done).toBe(true);
    expect(nextSetupStep(group)).toBe("limit");
  });

  it("is finished with a key, a model for someone and a monthly limit", () => {
    const steps = setupSteps({
      connections: [connection],
      rules: [rule("model", { everyone: true })],
      limits: [limit(60_000_000)],
    });
    expect(steps.every((step) => step.done)).toBe(true);
    expect(nextSetupStep(steps)).toBeNull();
  });
});
