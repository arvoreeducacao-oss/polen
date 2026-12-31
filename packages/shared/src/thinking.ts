import type { TaskKind } from "./auto-model.ts";
import type { MessageKey } from "./i18n/en.ts";
import { effortLevels, type Effort } from "./models.ts";

export type ThinkingRequest = { requested: Effort | null; kind: TaskKind | null };

export type EffortChoices = { efforts: readonly Effort[]; defaultEffort: Effort | null };

export const thinkingLevels = ["quick", "normal", "deep", "max"] as const;
export type ThinkingLevel = (typeof thinkingLevels)[number];

const levelEffort: Record<ThinkingLevel, Effort> = { quick: "low", normal: "medium", deep: "high", max: "xhigh" };

export function effortOfLevel(level: ThinkingLevel): Effort {
  return levelEffort[level];
}

export function levelOfEffort(effort: Effort | null): ThinkingLevel | null {
  if (!effort) return null;
  if (effort === "max") return "max";
  return thinkingLevels.find((level) => levelEffort[level] === effort) ?? null;
}

export function levelsFor(model: EffortChoices | null | undefined): ThinkingLevel[] {
  if (!model) return [...thinkingLevels];
  return thinkingLevels.filter((level) => model.efforts.includes(levelEffort[level]));
}

export function thinkingLevelKey(level: ThinkingLevel | null): MessageKey {
  return level ? `composer.thinking.${level}` : "composer.thinking.auto";
}

export function thinkingHintKey(level: ThinkingLevel | null): MessageKey {
  return level ? `composer.thinking.${level}Hint` : "composer.thinking.autoHint";
}

export function autoEffort(kind: TaskKind): Effort {
  switch (kind) {
    case "quick":
    case "voice":
      return "low";
    case "writing":
    case "reading":
    case "research":
      return "medium";
    case "analysis":
    case "slides_design":
    case "code":
      return "high";
  }
}

function rank(effort: Effort): number {
  return effortLevels.indexOf(effort);
}

function closestEffort(model: EffortChoices, wanted: Effort): Effort | null {
  if (model.efforts.includes(wanted)) return wanted;
  const below = model.efforts.filter((effort) => rank(effort) < rank(wanted)).sort((a, b) => rank(a) - rank(b));
  if (below.length > 0) return below.at(-1) ?? null;
  return [...model.efforts].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

export function canThink(model: EffortChoices | null | undefined): boolean {
  return (model?.efforts.length ?? 0) > 0;
}

export function chooseEffort(model: EffortChoices, request: ThinkingRequest): Effort | null {
  if (model.efforts.length === 0) return null;
  if (request.requested) return closestEffort(model, request.requested);
  if (request.kind) return closestEffort(model, autoEffort(request.kind));
  return model.defaultEffort ?? closestEffort(model, "medium");
}
