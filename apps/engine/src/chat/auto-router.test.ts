import { describe, expect, it } from "vitest";
import {
  openBring,
  type AutoPolicy,
  type Connection,
  type ModelOption,
  type SpendState,
  type TaskClassification,
} from "@polen/shared";
import type { ConnectionService } from "../connections/service.ts";
import { openDatabase } from "../db/client.ts";
import { AutoRouter, type AutoTurn, type TaskClassifier } from "./auto-router.ts";
import { ChatRepository } from "./repository.ts";

function connection(id: string, kind: Connection["kind"], position: number, status: Connection["status"] = "ready") {
  return {
    id,
    provider: kind === "plan" ? "claude_code" : "anthropic",
    kind,
    label: id,
    baseUrl: null,
    account: null,
    status,
    errorCode: null,
    limitResetsAt: null,
    usageWindow: null,
    position,
    hasKey: kind === "api_key",
    createdAt: "2026-11-01T00:00:00.000Z",
  } satisfies Connection;
}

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

const plan = connection("con_plan", "plan", 0);
const key = connection("con_key", "api_key", 1);
const planModels = [
  model("con_plan", "claude-opus-5-5", "Opus 5.5", true),
  model("con_plan", "claude-sonnet-5-5", "Sonnet 5.5"),
  model("con_plan", "claude-haiku-5-5", "Haiku 5.5"),
];
const keyModels = [
  model("con_key", "claude-sonnet-5-5", "Sonnet 5.5"),
  model("con_key", "claude-haiku-5-5", "Haiku 5.5"),
];

async function setup(
  options: {
    connections?: Connection[];
    models?: ModelOption[];
    policy?: AutoPolicy;
    spend?: Map<string, SpendState>;
    classify?: TaskClassifier;
    budgetMs?: number;
  } = {},
) {
  const { db } = await openDatabase({ memory: true });
  const repository = new ChatRepository(db);
  const connections = {
    list: async () => options.connections ?? [plan, key],
    models: async () => options.models ?? [...planModels, ...keyModels],
  } as unknown as ConnectionService;
  const router = new AutoRouter({ connections, repository, budgetMs: options.budgetMs ?? 50 });
  router.use({
    ...(options.policy ? { policy: async () => options.policy as AutoPolicy } : {}),
    ...(options.spend ? { spend: async () => options.spend as Map<string, SpendState> } : {}),
    ...(options.classify ? { classify: options.classify } : {}),
    artifactKind: async (id) => (id === "art_deck" ? "deck" : null),
  });
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: { connectionId: "auto", modelId: "auto" },
    effort: null,
  });
  const turn = (text: string, extra: Partial<AutoTurn> = {}): AutoTurn => ({
    conversationId: conversation.id,
    incognito: false,
    text,
    attachments: [],
    selectionArtifactId: null,
    webSearch: false,
    dictated: false,
    ...extra,
  });
  return { router, repository, conversation, turn };
}

function countingClassifier(answer: TaskClassification | null | "hang" | "throw") {
  const calls: string[] = [];
  const classify: TaskClassifier = async ({ signals, signal }) => {
    calls.push(signals.text);
    if (answer === "throw") throw new Error("provider down");
    if (answer === "hang")
      return new Promise((resolve) => signal.addEventListener("abort", () => resolve(null), { once: true }));
    return answer;
  };
  return { classify, calls };
}

describe("AutoRouter", () => {
  it("sends slides to the strong model and records why", async () => {
    const { router, turn } = await setup();
    const outcome = await router.decide(turn("Monta 6 slides com o resultado do trimestre"));
    expect(outcome).toEqual({
      ok: true,
      model: { connectionId: "con_plan", modelId: "claude-opus-5-5" },
      decision: {
        kind: "slides_design",
        confidence: 0.85,
        classifiedBy: "rules",
        reason: { by: "rule", rule: "mentions_slides" },
        source: "default",
        tier: "capable",
        skipped: [],
      },
    });
  });

  it("sends a quick question to the fast model", async () => {
    const { router, turn } = await setup();
    const outcome = await router.decide(turn("What was revenue in Q3?"));
    expect(outcome).toMatchObject({ ok: true, model: { modelId: "claude-haiku-5-5" }, decision: { kind: "quick" } });
  });

  it("asks the classifier only when the rules are not sure, and keeps its answer for the same turn", async () => {
    const { classify, calls } = countingClassifier({ kind: "analysis", confidence: 0.9, reason: "Asks for numbers." });
    const { router, turn } = await setup({ classify });

    await router.decide(turn("What was revenue in Q3?"));
    expect(calls).toEqual([]);

    const unsure = turn("Me ajuda a pensar na meta de vendas para o ano que vem, com o time de dez pessoas");
    const first = await router.decide(unsure);
    const second = await router.decide(unsure);
    expect(calls).toHaveLength(1);
    expect(first).toMatchObject({
      ok: true,
      model: { modelId: "claude-opus-5-5" },
      decision: { kind: "analysis", classifiedBy: "model", reason: { by: "model", text: "Asks for numbers." } },
    });
    expect(second).toEqual(first);
  });

  it("falls back to the rules when the classifier is slow", async () => {
    const { classify } = countingClassifier("hang");
    const { router, turn } = await setup({ classify, budgetMs: 20 });
    const started = Date.now();
    const outcome = await router.decide(turn("Me ajuda a pensar na meta de vendas do ano que vem"));
    expect(Date.now() - started).toBeLessThan(1000);
    expect(outcome).toMatchObject({ ok: true, decision: { classifiedBy: "rules_fallback", reason: { by: "rule" } } });
  });

  it("falls back to the rules when the classifier fails", async () => {
    const { classify } = countingClassifier("throw");
    const { router, turn } = await setup({ classify });
    const outcome = await router.decide(turn("Me ajuda a pensar na meta de vendas do ano que vem"));
    expect(outcome).toMatchObject({ ok: true, decision: { classifiedBy: "rules_fallback", kind: "quick" } });
  });

  it("never sends an incognito message to the classifier", async () => {
    const { classify, calls } = countingClassifier({ kind: "writing", confidence: 0.9, reason: "A text." });
    const { router, turn } = await setup({ classify });
    await router.decide(turn("Me ajuda a pensar na meta de vendas do ano que vem", { incognito: true }));
    expect(calls).toEqual([]);
  });

  it("keeps a short follow-up on the kind of the last answer", async () => {
    const { router, repository, conversation, turn } = await setup();
    await repository.insertMessage({
      conversationId: conversation.id,
      seq: 1,
      role: "assistant",
      parts: [{ type: "text", text: "Churn went up 2 points." }],
      status: "done",
      model: { connectionId: "con_plan", modelId: "claude-opus-5-5" },
      modelLabel: "Opus 5.5",
      connectionLabel: "con_plan",
      compareGroup: null,
      auto: {
        kind: "analysis",
        confidence: 0.9,
        classifiedBy: "rules",
        reason: { by: "rule", rule: "sheet_attached" },
        source: "default",
        tier: "capable",
        skipped: [],
      },
    });
    const outcome = await router.decide(turn("E no Q2?"));
    expect(outcome).toMatchObject({ ok: true, decision: { kind: "analysis", reason: { rule: "follow_up" } } });
  });

  it("follows the kind of the artifact the person selected", async () => {
    const { router, turn } = await setup();
    const outcome = await router.decide(turn("Make this bigger", { selectionArtifactId: "art_deck" }));
    expect(outcome).toMatchObject({
      ok: true,
      decision: { kind: "slides_design", reason: { rule: "artifact_selected" } },
    });
  });

  it("reads a csv as a spreadsheet", async () => {
    const { router, turn } = await setup();
    const outcome = await router.decide(
      turn("What stands out?", { attachments: [{ name: "orders.csv", mime: "text/csv" }] }),
    );
    expect(outcome).toMatchObject({ ok: true, decision: { kind: "analysis", reason: { rule: "sheet_attached" } } });
  });

  it("puts the company's choice first", async () => {
    const policy: AutoPolicy = {
      company: { slides_design: { connectionId: "con_key", modelId: "claude-sonnet-5-5" } },
      person: {},
      bring: openBring,
    };
    const { router, turn } = await setup({ policy });
    const outcome = await router.decide(turn("Monta 6 slides com o resultado do trimestre"));
    expect(outcome).toMatchObject({
      ok: true,
      model: { connectionId: "con_key", modelId: "claude-sonnet-5-5" },
      decision: { source: "company" },
    });
  });

  it("skips a plan at its limit and says so", async () => {
    const { router, turn } = await setup({ connections: [connection("con_plan", "plan", 0, "limited"), key] });
    const outcome = await router.decide(turn("Monta 6 slides com o resultado do trimestre"));
    expect(outcome).toMatchObject({ ok: true, model: { connectionId: "con_key", modelId: "claude-sonnet-5-5" } });
    if (!outcome.ok) throw new Error("expected a model");
    expect(outcome.decision.skipped[0]).toMatchObject({ label: "Opus 5.5", reason: "plan_limit" });
  });

  it("refuses with the spend limit when only blocked keys are left", async () => {
    const { router, turn } = await setup({
      connections: [key],
      models: keyModels,
      spend: new Map([["con_key", "blocked"]]),
    });
    expect(await router.decide(turn("What was revenue in Q3?"))).toEqual({ ok: false, code: "spend_limit" });
  });

  it("refuses with no connection when there is nothing to use", async () => {
    const { router, turn } = await setup({ connections: [], models: [] });
    expect(await router.decide(turn("What was revenue in Q3?"))).toEqual({ ok: false, code: "no_connection" });
  });
});
