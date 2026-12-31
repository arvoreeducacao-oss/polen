import { describe, expect, it } from "vitest";
import { translate, type MessageKey } from "@polen/shared/i18n";
import type { AutoDecision } from "@polen/shared";
import { explainAuto } from "./auto-choice.ts";

const english = (key: MessageKey, vars?: Record<string, string | number>) => translate("en", key, vars);
const portuguese = (key: MessageKey, vars?: Record<string, string | number>) => translate("pt-BR", key, vars);

const slides: AutoDecision = {
  kind: "slides_design",
  confidence: 0.85,
  classifiedBy: "rules",
  reason: { by: "rule", rule: "mentions_slides" },
  source: "company",
  tier: "balanced",
  skipped: [],
};

describe("explainAuto", () => {
  it("names the model and the kind, and says the company chose it", () => {
    expect(explainAuto(slides, "Sonnet 5.5", portuguese)).toEqual({
      line: "Automático: Sonnet 5.5",
      kind: "slides e design",
      title: "Por que Sonnet 5.5",
      reason: "A mensagem pede slides.",
      source: "A sua empresa escolheu Sonnet 5.5 para slides e design.",
      skipped: null,
    });
  });

  it("points to the person's own setting", () => {
    const decision: AutoDecision = {
      ...slides,
      kind: "code",
      source: "person",
      reason: { by: "rule", rule: "mentions_code" },
    };
    expect(explainAuto(decision, "Opus 5.5", english).source).toBe(
      "You chose Opus 5.5 for code in Which AI does what.",
    );
  });

  it("describes the default by the tier it gave", () => {
    const decision: AutoDecision = {
      ...slides,
      kind: "quick",
      source: "default",
      tier: "fast",
      reason: { by: "rule", rule: "short_question" },
    };
    expect(explainAuto(decision, "Haiku 5.5", portuguese)).toMatchObject({
      kind: "pergunta rápida",
      reason: "Pergunta curta.",
      source: "Modelo rápido para pergunta rápida.",
    });
  });

  it("shows the classifier's own reason and the first model left out", () => {
    const decision: AutoDecision = {
      ...slides,
      kind: "analysis",
      classifiedBy: "model",
      reason: { by: "model", text: "Asks to compare plans by churn." },
      source: "default",
      tier: "capable",
      skipped: [
        { model: { connectionId: "plan", modelId: "claude-opus-5-5" }, label: "Opus 5.5", reason: "plan_limit" },
        { model: { connectionId: "key", modelId: "claude-opus-5-5" }, label: "Opus 5.5", reason: "spend_limit" },
      ],
    };
    expect(explainAuto(decision, "Sonnet 5.5", english)).toMatchObject({
      reason: "Asks to compare plans by churn.",
      source: "A strong model for data analysis.",
      skipped: "Opus 5.5 was skipped: its plan hit the limit.",
    });
  });
});
