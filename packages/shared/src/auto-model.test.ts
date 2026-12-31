import { describe, expect, it } from "vitest";
import {
  AutoDecision,
  CompanyTaskModels,
  autoKindKey,
  autoRuleKey,
  autoRules,
  autoSkipKey,
  autoSourceKey,
  chooseAutoModel,
  classifyByRules,
  defaultTier,
  isSure,
  kindOfArtifact,
  needsTools,
  openBring,
  personChoices,
  routingAttachmentKind,
  skipReasons,
  taskKinds,
  type AutoCandidate,
  type AutoPolicy,
  type TurnSignals,
} from "./auto-model.ts";
import { Message } from "./chat.ts";
import { en } from "./i18n/en.ts";
import { ptBR } from "./i18n/pt-BR.ts";
import { modelTiers } from "./models.ts";
import { artifactKinds } from "./work.ts";

function signals(text: string, extra: Partial<TurnSignals> = {}): TurnSignals {
  return {
    text,
    attachments: [],
    selection: null,
    recentArtifact: null,
    webSearch: false,
    dictated: false,
    historyTurns: 0,
    previousKind: null,
    ...extra,
  };
}

describe("classifyByRules", () => {
  it("sends a short question to quick", () => {
    expect(classifyByRules(signals("What was Northwind's revenue last quarter?"))).toEqual({
      kind: "quick",
      rule: "short_question",
      confidence: 0.8,
    });
  });

  it("is not sure about a short line that is not a question", () => {
    const result = classifyByRules(signals("Northwind board meeting"));
    expect(result.kind).toBe("quick");
    expect(isSure(result)).toBe(false);
  });

  it("sends a request for a text to writing", () => {
    expect(
      classifyByRules(signals("Escreva um e-mail para os fornecedores sobre o novo prazo de entrega")),
    ).toMatchObject({ kind: "writing", rule: "mentions_writing" });
  });

  it("sends a spreadsheet to analysis", () => {
    expect(classifyByRules(signals("What stands out here?", { attachments: ["spreadsheet"] }))).toMatchObject({
      kind: "analysis",
      rule: "sheet_attached",
    });
  });

  it("sends a question about metrics to analysis", () => {
    expect(classifyByRules(signals("Monta um gráfico de churn por plano no último trimestre"))).toMatchObject({
      kind: "analysis",
      rule: "mentions_data",
    });
  });

  it("sends slides to slides and design, with accents or without", () => {
    const withAccents = classifyByRules(signals("Monta 6 slides com o resultado para a reunião de segunda"));
    const without = classifyByRules(signals("faz uma apresentacao do trimestre"));
    expect(withAccents).toMatchObject({ kind: "slides_design", rule: "mentions_slides" });
    expect(without).toMatchObject({ kind: "slides_design", rule: "mentions_slides" });
    expect(isSure(withAccents)).toBe(true);
  });

  it("sends a design request to slides and design", () => {
    expect(classifyByRules(signals("Draw a landing page for the Northwind spring sale"))).toMatchObject({
      kind: "slides_design",
      rule: "mentions_design",
    });
  });

  it("sends code to code", () => {
    expect(classifyByRules(signals("Why does this fail?\n```ts\nconst total = rows.reduce(sum)\n```"))).toMatchObject({
      kind: "code",
      rule: "code_in_message",
    });
    expect(classifyByRules(signals("Refactor the invoice function so the totals round once"))).toMatchObject({
      kind: "code",
      rule: "mentions_code",
    });
  });

  it("sends a stack trace to code", () => {
    const trace = "TypeError: rows is undefined\n    at total (src/billing/totals.ts:12:9)";
    expect(classifyByRules(signals(trace)).kind).toBe("code");
  });

  it("sends web search to research", () => {
    expect(classifyByRules(signals("Quais concorrentes lançaram plano anual?", { webSearch: true }))).toEqual({
      kind: "research",
      rule: "web_search",
      confidence: 0.95,
    });
    expect(classifyByRules(signals("Pesquise na web quem lançou plano anual este mês")).kind).toBe("research");
  });

  it("sends an image or a file to reading", () => {
    expect(classifyByRules(signals("What does this say?", { attachments: ["image"] }))).toMatchObject({
      kind: "reading",
      rule: "image_attached",
    });
    expect(classifyByRules(signals("Summarize the key points", { attachments: ["pdf"] }))).toMatchObject({
      kind: "reading",
      rule: "file_attached",
    });
  });

  it("lets a clear request win over the attachment it reads", () => {
    expect(classifyByRules(signals("Turn this screenshot into slides", { attachments: ["image"] })).kind).toBe(
      "slides_design",
    );
  });

  it("sends a dictated message to voice", () => {
    expect(classifyByRules(signals("What time is the board meeting?", { dictated: true }))).toEqual({
      kind: "voice",
      rule: "dictated",
      confidence: 0.9,
    });
    expect(classifyByRules(signals("Me lembra do que falamos ontem", { dictated: true })).kind).toBe("voice");
  });

  it("keeps a dictated message that clearly asks for other work on that work", () => {
    expect(classifyByRules(signals("Monta 6 slides com o resultado do trimestre", { dictated: true })).kind).toBe(
      "slides_design",
    );
    expect(classifyByRules(signals("Write a long report on churn", { dictated: true })).kind).toBe("writing");
  });

  it("follows the artifact the person pointed at", () => {
    expect(classifyByRules(signals("Make this bigger", { selection: "deck" }))).toMatchObject({
      kind: "slides_design",
      rule: "artifact_selected",
    });
  });

  it("keeps a short follow-up on the artifact the chat is working on", () => {
    expect(classifyByRules(signals("Use green for the title", { recentArtifact: "spreadsheet" }))).toMatchObject({
      kind: "analysis",
      rule: "recent_artifact",
    });
  });

  it("keeps a short follow-up on the last kind without calling a model", () => {
    const result = classifyByRules(signals("And for Q2?", { previousKind: "analysis", historyTurns: 2 }));
    expect(result).toEqual({ kind: "analysis", rule: "follow_up", confidence: 0.8 });
    expect(isSure(result)).toBe(true);
  });

  it("does not keep the last kind when the new message names another", () => {
    expect(classifyByRules(signals("Now turn it into slides", { previousKind: "analysis" })).kind).toBe(
      "slides_design",
    );
  });

  it("is not sure when the message mixes kinds", () => {
    const result = classifyByRules(signals("Escreva um e-mail com os números da planilha do trimestre"));
    expect(result.kind).toBe("analysis");
    expect(isSure(result)).toBe(false);
  });

  it("gives a run of the person's agent a strong model, even after a quick answer", () => {
    for (const trigger of ["[agent:brief]", "[agent:check]", "[agent:open]", "[agent:memory]"]) {
      const result = classifyByRules(signals(trigger, { previousKind: "quick", historyTurns: 9 }));
      expect(result).toEqual({ kind: "analysis", rule: "agent_run", confidence: 0.95 });
      expect(defaultTier(result.kind)).toBe("capable");
      expect(needsTools(result.kind)).toBe(true);
    }
  });

  it("is not sure about a long message with nothing to go on", () => {
    const result = classifyByRules(signals("Me ajuda a pensar ".repeat(20)));
    expect(result).toMatchObject({ kind: "writing", rule: "unclear" });
    expect(isSure(result)).toBe(false);
  });
});

describe("routingAttachmentKind", () => {
  it("treats csv and tsv as spreadsheets", () => {
    expect(routingAttachmentKind({ name: "orders.csv", mime: "text/csv" })).toBe("spreadsheet");
    expect(routingAttachmentKind({ name: "orders.tsv", mime: "text/plain" })).toBe("spreadsheet");
    expect(routingAttachmentKind({ name: "photo.png", mime: "image/png" })).toBe("image");
  });
});

describe("the kind table", () => {
  it("maps every artifact kind to a task kind", () => {
    for (const kind of artifactKinds) expect(taskKinds).toContain(kindOfArtifact(kind));
  });

  it("gives every kind a tier", () => {
    expect(Object.fromEntries(taskKinds.map((kind) => [kind, defaultTier(kind)]))).toEqual({
      quick: "fast",
      writing: "balanced",
      analysis: "capable",
      slides_design: "capable",
      code: "capable",
      research: "balanced",
      reading: "balanced",
      voice: "fast",
    });
  });

  it("asks for tools where the work uses them", () => {
    expect(taskKinds.filter(needsTools)).toEqual(["analysis", "slides_design", "code", "research"]);
  });
});

function candidate(connectionId: string, modelId: string, extra: Partial<AutoCandidate> = {}): AutoCandidate {
  return {
    connectionId,
    modelId,
    label: modelId,
    source: "api_key",
    status: "ready",
    spend: "ok",
    supportsImages: true,
    supportsTools: true,
    recommended: false,
    order: 0,
    ...extra,
  };
}

const plan = [
  candidate("plan", "claude-opus-5-5", { source: "plan", spend: "none", order: 0, recommended: true }),
  candidate("plan", "claude-sonnet-5-5", { source: "plan", spend: "none", order: 0 }),
  candidate("plan", "claude-haiku-5-5", { source: "plan", spend: "none", order: 0 }),
];
const key = [candidate("key", "claude-sonnet-5-5", { order: 1 }), candidate("key", "claude-haiku-5-5", { order: 1 })];
const company = [candidate("org:northwind", "claude-sonnet-5-5", { source: "company", order: 2 })];
const local = [candidate("ollama", "llama3.3", { source: "local", spend: "none", order: 3, supportsImages: false })];

const noChoices: AutoPolicy = { company: {}, person: {}, bring: openBring };
const needsNothing = { images: false, tools: false };

describe("chooseAutoModel", () => {
  it("gives slides, design, code and analysis a strong model", () => {
    for (const kind of ["slides_design", "code", "analysis"] as const) {
      const choice = chooseAutoModel({ kind, needs: needsNothing, candidates: [...plan, ...key], policy: noChoices });
      expect(choice.pick).toMatchObject({
        model: { connectionId: "plan", modelId: "claude-opus-5-5" },
        source: "default",
      });
    }
  });

  it("gives a quick question a fast model", () => {
    const choice = chooseAutoModel({
      kind: "quick",
      needs: needsNothing,
      candidates: [...plan, ...key],
      policy: noChoices,
    });
    expect(choice.pick).toMatchObject({ model: { modelId: "claude-haiku-5-5" }, tier: "fast" });
  });

  it("gives writing a balanced model", () => {
    const choice = chooseAutoModel({
      kind: "writing",
      needs: needsNothing,
      candidates: [...plan, ...key],
      policy: noChoices,
    });
    expect(choice.pick?.model).toEqual({ connectionId: "plan", modelId: "claude-sonnet-5-5" });
  });

  it("puts the company's choice first", () => {
    const policy: AutoPolicy = {
      company: { slides_design: { connectionId: "org:northwind", modelId: "claude-sonnet-5-5" } },
      person: { slides_design: { connectionId: "key", modelId: "claude-sonnet-5-5" } },
      bring: openBring,
    };
    const choice = chooseAutoModel({
      kind: "slides_design",
      needs: needsNothing,
      candidates: [...plan, ...key, ...company],
      policy,
    });
    expect(choice.pick).toMatchObject({ model: { connectionId: "org:northwind" }, source: "company" });
  });

  it("falls to the person's choice when the company's model hit the company limit", () => {
    const policy: AutoPolicy = {
      company: { code: { connectionId: "org:northwind", modelId: "claude-sonnet-5-5" } },
      person: { code: { connectionId: "key", modelId: "claude-sonnet-5-5" } },
      bring: openBring,
    };
    const choice = chooseAutoModel({
      kind: "code",
      needs: needsNothing,
      candidates: [...key, candidate("org:northwind", "claude-sonnet-5-5", { source: "company", status: "limited" })],
      policy,
    });
    expect(choice.pick).toMatchObject({ model: { connectionId: "key" }, source: "person" });
    expect(choice.skipped).toEqual([
      {
        model: { connectionId: "org:northwind", modelId: "claude-sonnet-5-5" },
        label: "claude-sonnet-5-5",
        reason: "company_limit",
      },
    ]);
  });

  it("falls to the default when the chosen model is gone", () => {
    const policy: AutoPolicy = {
      company: {},
      person: { research: { connectionId: "removed", modelId: "gpt-5" } },
      bring: openBring,
    };
    const choice = chooseAutoModel({ kind: "research", needs: needsNothing, candidates: plan, policy });
    expect(choice.pick?.source).toBe("default");
    expect(choice.skipped[0]).toMatchObject({ reason: "not_offered" });
  });

  it("skips a plan that hit its limit, as the fallback order does", () => {
    const limited = plan.map((item) => ({ ...item, status: "limited" as const }));
    const choice = chooseAutoModel({
      kind: "slides_design",
      needs: needsNothing,
      candidates: [...limited, ...key],
      policy: noChoices,
    });
    expect(choice.pick?.model).toEqual({ connectionId: "key", modelId: "claude-sonnet-5-5" });
    expect(choice.skipped).toContainEqual({
      model: { connectionId: "plan", modelId: "claude-opus-5-5" },
      label: "claude-opus-5-5",
      reason: "plan_limit",
    });
  });

  it("skips keys that hit the person's monthly limit", () => {
    const blocked = key.map((item) => ({ ...item, spend: "blocked" as const }));
    const choice = chooseAutoModel({
      kind: "quick",
      needs: needsNothing,
      candidates: [...blocked, ...local],
      policy: noChoices,
    });
    expect(choice.pick?.model).toEqual({ connectionId: "ollama", modelId: "llama3.3" });
    expect(choice.skipped).toContainEqual({
      model: { connectionId: "key", modelId: "claude-haiku-5-5" },
      label: "claude-haiku-5-5",
      reason: "spend_limit",
    });
  });

  it("prefers a plan over keys close to the monthly limit", () => {
    const warned = key.map((item) => ({ ...item, spend: "warning" as const, order: 0 }));
    const laterPlan = plan.map((item) => ({ ...item, order: 1 }));
    const choice = chooseAutoModel({
      kind: "quick",
      needs: needsNothing,
      candidates: [...warned, ...laterPlan],
      policy: noChoices,
    });
    expect(choice.pick?.model).toEqual({ connectionId: "plan", modelId: "claude-haiku-5-5" });
  });

  it("follows the fallback order between equal models", () => {
    const choice = chooseAutoModel({
      kind: "writing",
      needs: needsNothing,
      candidates: [...key, ...plan.map((item) => ({ ...item, order: 5 }))],
      policy: noChoices,
    });
    expect(choice.pick?.model.connectionId).toBe("key");
  });

  it("respects the company's policy on plans, keys and local models", () => {
    const policy: AutoPolicy = {
      company: {},
      person: {},
      bring: { ownPlans: false, ownApiKeys: false, localModels: false },
    };
    const choice = chooseAutoModel({
      kind: "code",
      needs: needsNothing,
      candidates: [...plan, ...key, ...local, ...company],
      policy,
    });
    expect(choice.pick?.model.connectionId).toBe("org:northwind");
    expect(choice.skipped.map((item) => item.reason)).toContain("company_policy");
  });

  it("skips a model that can't read the image attached", () => {
    const choice = chooseAutoModel({
      kind: "reading",
      needs: { images: true, tools: false },
      candidates: [...local, candidate("key", "gpt-5-mini", { order: 4 })],
      policy: noChoices,
    });
    expect(choice.pick?.model.modelId).toBe("gpt-5-mini");
  });

  it("skips a person's choice that can't use tools", () => {
    const policy: AutoPolicy = {
      company: {},
      person: { code: { connectionId: "ollama", modelId: "llama3.3" } },
      bring: openBring,
    };
    const choice = chooseAutoModel({
      kind: "code",
      needs: { images: false, tools: true },
      candidates: [...key, ...local.map((item) => ({ ...item, supportsTools: false }))],
      policy,
    });
    expect(choice.pick?.source).toBe("default");
    expect(choice.skipped[0]).toMatchObject({ reason: "no_tools" });
  });

  it("returns no pick, with the reasons, when nothing is usable", () => {
    const choice = chooseAutoModel({
      kind: "writing",
      needs: needsNothing,
      candidates: key.map((item) => ({ ...item, spend: "blocked" as const })),
      policy: noChoices,
    });
    expect(choice.pick).toBeNull();
    expect(choice.skipped.map((item) => item.reason)).toEqual(["spend_limit", "spend_limit"]);
  });

  it("uses an unknown model when it is the only one, and prefers the recommended", () => {
    const codex = [
      candidate("codex", "default", { source: "plan", recommended: true }),
      candidate("codex", "other", { source: "plan" }),
    ];
    const choice = chooseAutoModel({ kind: "code", needs: needsNothing, candidates: codex, policy: noChoices });
    expect(choice.pick).toMatchObject({ model: { modelId: "default" }, tier: "capable" });
  });

  it("returns no pick when there is no candidate at all", () => {
    expect(chooseAutoModel({ kind: "quick", needs: needsNothing, candidates: [], policy: noChoices })).toEqual({
      pick: null,
      skipped: [],
    });
  });
});

describe("personChoices", () => {
  it("maps the jobs the person set to the kinds they cover, and skips Automatic", () => {
    expect(
      personChoices({
        chat: { connectionId: "auto", modelId: "auto" },
        code: { connectionId: "key", modelId: "claude-opus-5-5" },
        research: { connectionId: "auto", modelId: "auto" },
        voice: null,
        background: null,
        titles: { connectionId: "key", modelId: "claude-haiku-5-5" },
      }),
    ).toEqual({ code: { connectionId: "key", modelId: "claude-opus-5-5" } });
  });
});

describe("CompanyTaskModels", () => {
  it("keeps the kinds it knows and drops the rest", () => {
    expect(
      CompanyTaskModels.parse({
        code: { connectionId: "northwind01", modelId: "claude-opus-5-5" },
        dance: { connectionId: "northwind01", modelId: "claude-opus-5-5" },
      }),
    ).toEqual({ code: { connectionId: "northwind01", modelId: "claude-opus-5-5" } });
  });
});

describe("the decision on a message", () => {
  const base = {
    id: "msg_1",
    conversationId: "c_1",
    role: "assistant",
    parts: [],
    model: { connectionId: "plan", modelId: "claude-sonnet-5-5" },
    modelLabel: "Sonnet 5.5",
    connectionLabel: "Claude plan",
    status: "done",
    errorCode: null,
    usage: null,
    compareGroup: null,
    chosen: null,
    feedback: null,
    createdAt: "2026-11-27T13:00:00.000Z",
  };

  it("round-trips a decision", () => {
    const auto = AutoDecision.parse({
      kind: "slides_design",
      confidence: 0.85,
      classifiedBy: "rules",
      reason: { by: "rule", rule: "mentions_slides" },
      source: "company",
      tier: "balanced",
      skipped: [],
    });
    expect(Message.parse({ ...base, auto }).auto).toEqual(auto);
  });

  it("reads an older message without a decision, and drops one it can't read", () => {
    expect(Message.parse(base).auto).toBeUndefined();
    expect(Message.parse({ ...base, auto: { kind: "dance" } }).auto).toBeNull();
  });
});

describe("the catalog", () => {
  const keys = [
    ...taskKinds.map(autoKindKey),
    ...autoRules.map(autoRuleKey),
    ...skipReasons.map(autoSkipKey),
    ...modelTiers.map((tier) => autoSourceKey("default", tier)),
    autoSourceKey("company", "capable"),
    autoSourceKey("person", "capable"),
  ];

  it("has every kind, rule, source and skip reason in English and Portuguese", () => {
    for (const messageKey of keys) {
      expect(en[messageKey]).toBeTruthy();
      expect(ptBR[messageKey]).toBeTruthy();
    }
  });
});
