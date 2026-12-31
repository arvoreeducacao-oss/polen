import type { CompanyConnection, CompanyModelRule, CompanySpendLimit } from "@polen/shared";
import { audienceReachesAnyone } from "./prices.ts";
import { hasLimit } from "./rules.ts";

export const setupStepIds = ["key", "models", "limit"] as const;
export type SetupStepId = (typeof setupStepIds)[number];

export type SetupStep = { id: SetupStepId; done: boolean };

export type SetupFacts = {
  connections: CompanyConnection[];
  rules: CompanyModelRule[];
  limits: CompanySpendLimit[];
};

export const setupStepPath: Record<SetupStepId, string> = {
  key: "/settings/company/connections",
  models: "/settings/company/models",
  limit: "/settings/company/models",
};

export function setupSteps(facts: SetupFacts): SetupStep[] {
  const done: Record<SetupStepId, boolean> = {
    key: facts.connections.length > 0,
    models: facts.rules.some((rule) => rule.kind === "model" && audienceReachesAnyone(rule.audience)),
    limit: facts.limits.some(hasLimit),
  };
  return setupStepIds.map((id) => ({ id, done: done[id] }));
}

export function nextSetupStep(steps: SetupStep[]): SetupStepId | null {
  return steps.find((step) => !step.done)?.id ?? null;
}
