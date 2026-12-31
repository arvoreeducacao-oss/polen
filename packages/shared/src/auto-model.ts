import { z } from "zod";
import { attachmentKind, attachmentKinds, type AttachmentKind } from "./attachments.ts";
import { ConnectionKind, ConnectionStatus } from "./connections.ts";
import type { MessageKey } from "./i18n/en.ts";
import { ModelSelection, ModelTier, isAuto, modelTier } from "./models.ts";
import { agentMemoryTrigger, agentMessageTriggerOf } from "./personal-agent.ts";
import { SpendState, type AiJob, type AiJobs } from "./personalize.ts";
import { ArtifactKind } from "./work.ts";

export const taskKinds = [
  "quick",
  "writing",
  "analysis",
  "slides_design",
  "code",
  "research",
  "reading",
  "voice",
] as const;
export const TaskKind = z.enum(taskKinds);
export type TaskKind = z.infer<typeof TaskKind>;

export const autoRules = [
  "agent_run",
  "dictated",
  "web_search",
  "artifact_selected",
  "code_in_message",
  "sheet_attached",
  "slides_attached",
  "image_attached",
  "file_attached",
  "mentions_slides",
  "mentions_design",
  "mentions_data",
  "mentions_code",
  "mentions_research",
  "mentions_writing",
  "recent_artifact",
  "follow_up",
  "short_question",
  "unclear",
] as const;
export const AutoRule = z.enum(autoRules);
export type AutoRule = z.infer<typeof AutoRule>;

export const RoutingAttachment = z.enum(attachmentKinds);

export const TurnSignals = z.object({
  text: z.string().max(200_000),
  attachments: z.array(RoutingAttachment).max(20),
  selection: ArtifactKind.nullable(),
  recentArtifact: ArtifactKind.nullable(),
  webSearch: z.boolean(),
  dictated: z.boolean(),
  historyTurns: z.number().int().min(0),
  previousKind: TaskKind.nullable(),
});
export type TurnSignals = z.infer<typeof TurnSignals>;

export const maxClassifierReasonLength = 160;

export const TaskClassification = z
  .object({
    kind: TaskKind,
    confidence: z.number().min(0).max(1),
    reason: z.string().trim().min(1).max(maxClassifierReasonLength),
  })
  .strict();
export type TaskClassification = z.infer<typeof TaskClassification>;

export const KindReason = z.discriminatedUnion("by", [
  z.object({ by: z.literal("rule"), rule: AutoRule }),
  z.object({ by: z.literal("model"), text: z.string().max(maxClassifierReasonLength) }),
]);
export type KindReason = z.infer<typeof KindReason>;

export const ClassifiedBy = z.enum(["rules", "model", "rules_fallback"]);
export type ClassifiedBy = z.infer<typeof ClassifiedBy>;

export const AutoSource = z.enum(["company", "person", "default"]);
export type AutoSource = z.infer<typeof AutoSource>;

export const skipReasons = [
  "plan_limit",
  "spend_limit",
  "company_limit",
  "company_policy",
  "unavailable",
  "no_images",
  "no_tools",
  "not_offered",
] as const;
export const SkipReason = z.enum(skipReasons);
export type SkipReason = z.infer<typeof SkipReason>;

export const SkippedModel = z.object({ model: ModelSelection, label: z.string(), reason: SkipReason });
export type SkippedModel = z.infer<typeof SkippedModel>;

export const maxSkippedModels = 5;

export const AutoDecision = z.object({
  kind: TaskKind,
  confidence: z.number().min(0).max(1),
  classifiedBy: ClassifiedBy,
  reason: KindReason,
  source: AutoSource,
  tier: ModelTier,
  skipped: z.array(SkippedModel).max(maxSkippedModels),
});
export type AutoDecision = z.infer<typeof AutoDecision>;

export const AutoCandidate = z.object({
  connectionId: z.string(),
  modelId: z.string(),
  label: z.string(),
  source: ConnectionKind,
  status: ConnectionStatus,
  spend: SpendState,
  supportsImages: z.boolean(),
  supportsTools: z.boolean(),
  recommended: z.boolean(),
  order: z.number().int(),
});
export type AutoCandidate = z.infer<typeof AutoCandidate>;

export const TaskChoices = z.partialRecord(TaskKind, ModelSelection);
export type TaskChoices = z.infer<typeof TaskChoices>;

export const CompanyTaskModel = z.object({
  connectionId: z.string().min(1).max(64),
  modelId: z.string().min(1).max(200),
});
export type CompanyTaskModel = z.infer<typeof CompanyTaskModel>;

export const CompanyTaskModels = z.record(z.string(), CompanyTaskModel).transform((stored) => {
  const known: Partial<Record<TaskKind, CompanyTaskModel>> = {};
  for (const kind of taskKinds) {
    const choice = stored[kind];
    if (choice) known[kind] = choice;
  }
  return known;
});
export type CompanyTaskModels = z.infer<typeof CompanyTaskModels>;

export const CompanyAiTasksView = z.object({ tasks: CompanyTaskModels });
export type CompanyAiTasksView = z.infer<typeof CompanyAiTasksView>;

export const PutCompanyAiTaskBody = z.object({ model: CompanyTaskModel.nullable() }).strict();
export type PutCompanyAiTaskBody = z.infer<typeof PutCompanyAiTaskBody>;

export const AutoPolicy = z.object({
  company: TaskChoices,
  person: TaskChoices,
  bring: z.object({ ownPlans: z.boolean(), ownApiKeys: z.boolean(), localModels: z.boolean() }),
});
export type AutoPolicy = z.infer<typeof AutoPolicy>;

export const openBring: AutoPolicy["bring"] = { ownPlans: true, ownApiKeys: true, localModels: true };

export const autoSureConfidence = 0.8;
export const shortFollowUpCharacters = 240;
export const shortQuestionCharacters = 160;
export const longRequestCharacters = 1500;

export type RuleClassification = { kind: TaskKind; confidence: number; rule: AutoRule };

export function isSure(classification: { confidence: number }): boolean {
  return classification.confidence >= autoSureConfidence;
}

export function routingAttachmentKind(file: { name: string; mime: string }): AttachmentKind | null {
  if (/\.(csv|tsv)$/i.test(file.name) || /^text\/(csv|tab-separated-values)$/i.test(file.mime)) return "spreadsheet";
  return attachmentKind({ name: file.name, type: file.mime });
}

export function kindOfArtifact(kind: ArtifactKind): TaskKind {
  switch (kind) {
    case "markdown":
    case "document":
      return "writing";
    case "html":
    case "react":
    case "code":
      return "code";
    case "svg":
    case "mermaid":
    case "presentation":
    case "deck":
    case "design":
    case "video":
    case "board":
      return "slides_design";
    case "spreadsheet":
      return "analysis";
    case "image":
      return "reading";
  }
}

type KeywordRule = { kind: TaskKind; rule: AutoRule; confidence: number; pattern: RegExp };

function words(list: readonly string[]): RegExp {
  return new RegExp(`\\b(?:${list.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`);
}

const keywordRules: readonly KeywordRule[] = [
  {
    kind: "slides_design",
    rule: "mentions_slides",
    confidence: 0.85,
    pattern: words([
      "slide",
      "slides",
      "apresentacao",
      "apresentacoes",
      "deck",
      "pitch",
      "keynote",
      "powerpoint",
      "pptx",
    ]),
  },
  {
    kind: "slides_design",
    rule: "mentions_design",
    confidence: 0.8,
    pattern: words([
      "design",
      "layout",
      "wireframe",
      "mockup",
      "prototipo",
      "prototype",
      "landing page",
      "logo",
      "logotipo",
      "banner",
      "poster",
      "cartaz",
      "identidade visual",
      "video",
      "videos",
      "animacao",
      "animation",
      "gif",
      "figma",
      "interface",
    ]),
  },
  {
    kind: "analysis",
    rule: "mentions_data",
    confidence: 0.8,
    pattern: words([
      "planilha",
      "planilhas",
      "spreadsheet",
      "csv",
      "excel",
      "xlsx",
      "grafico",
      "graficos",
      "chart",
      "charts",
      "dashboard",
      "metrica",
      "metricas",
      "metric",
      "metrics",
      "kpi",
      "kpis",
      "pivot",
      "tabela dinamica",
      "regressao",
      "regression",
      "correlacao",
      "correlation",
      "mediana",
      "median",
      "desvio padrao",
      "standard deviation",
      "cohort",
      "coorte",
      "analise de dados",
      "data analysis",
      "dataset",
    ]),
  },
  {
    kind: "code",
    rule: "mentions_code",
    confidence: 0.8,
    pattern: words([
      "codigo",
      "code",
      "funcao",
      "function",
      "bug",
      "stack trace",
      "stacktrace",
      "typescript",
      "javascript",
      "python",
      "sql",
      "regex",
      "endpoint",
      "refatora",
      "refatorar",
      "refactor",
      "compila",
      "compile",
      "repositorio",
      "repository",
      "pull request",
      "commit",
      "react",
      "css",
    ]),
  },
  {
    kind: "research",
    rule: "mentions_research",
    confidence: 0.8,
    pattern: words([
      "pesquise",
      "pesquisar",
      "pesquisa na web",
      "pesquisa na internet",
      "procure na web",
      "procure na internet",
      "busque na web",
      "busque na internet",
      "search the web",
      "look up",
      "research",
      "noticias",
      "news",
      "cotacao",
      "fontes",
      "sources",
    ]),
  },
  {
    kind: "writing",
    rule: "mentions_writing",
    confidence: 0.8,
    pattern: words([
      "escreva",
      "escrever",
      "escreve",
      "write",
      "redija",
      "redigir",
      "draft",
      "rascunho",
      "email",
      "e-mail",
      "carta",
      "letter",
      "post",
      "artigo",
      "article",
      "texto",
      "essay",
      "redacao",
      "resuma",
      "resumir",
      "resumo",
      "summarize",
      "summary",
      "traduza",
      "traduzir",
      "translate",
      "revise",
      "revisar",
      "proofread",
      "reescreva",
      "rewrite",
      "legenda",
      "caption",
    ]),
  },
];

const keywordPriority: readonly TaskKind[] = ["slides_design", "analysis", "code", "research", "writing"];
const mixedKeywordConfidence = 0.55;
const strongKeywordKinds: ReadonlySet<TaskKind> = new Set(["slides_design", "analysis", "code"]);

function plain(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function keywordClassification(text: string): RuleClassification | null {
  const normalized = plain(text);
  const hits = keywordRules.filter((rule) => rule.pattern.test(normalized));
  const kinds = new Set(hits.map((hit) => hit.kind));
  if (kinds.size === 0) return null;
  const top = keywordPriority.find((kind) => kinds.has(kind));
  const best = hits.find((hit) => hit.kind === top) ?? hits[0];
  if (!best) return null;
  return { kind: best.kind, rule: best.rule, confidence: kinds.size === 1 ? best.confidence : mixedKeywordConfidence };
}

function attachmentClassification(attachments: readonly AttachmentKind[]): RuleClassification | null {
  if (attachments.includes("spreadsheet")) return { kind: "analysis", rule: "sheet_attached", confidence: 0.9 };
  if (attachments.includes("presentation")) return { kind: "slides_design", rule: "slides_attached", confidence: 0.85 };
  if (attachments.includes("image")) return { kind: "reading", rule: "image_attached", confidence: 0.85 };
  if (attachments.length > 0) return { kind: "reading", rule: "file_attached", confidence: 0.8 };
  return null;
}

function hasCode(text: string): boolean {
  return (
    text.includes("```") || /^\s+at .+:\d+:\d+\)?$/m.test(text) || /Traceback \(most recent call last\)/.test(text)
  );
}

function looksLikeQuestion(text: string): boolean {
  const trimmed = plain(text).trim();
  return (
    trimmed.endsWith("?") ||
    /^(qual|quais|quanto|quantos|quantas|quando|onde|quem|como|por que|porque|o que|what|which|how|when|where|who|why|is|are|can|does)\b/.test(
      trimmed,
    )
  );
}

export function classifyByRules(signals: TurnSignals): RuleClassification {
  const written = classifyWrittenTurn(signals);
  if (!signals.dictated || (isSure(written) && written.kind !== "quick")) return written;
  return { kind: "voice", rule: "dictated", confidence: 0.9 };
}

function classifyWrittenTurn(signals: TurnSignals): RuleClassification {
  const text = signals.text.trim();
  if (agentMessageTriggerOf(text) || text === agentMemoryTrigger)
    return { kind: "analysis", rule: "agent_run", confidence: 0.95 };
  if (signals.selection) return { kind: kindOfArtifact(signals.selection), rule: "artifact_selected", confidence: 0.9 };
  if (signals.webSearch) return { kind: "research", rule: "web_search", confidence: 0.95 };
  if (hasCode(text)) return { kind: "code", rule: "code_in_message", confidence: 0.9 };

  const keywords = keywordClassification(text);
  const attached = attachmentClassification(signals.attachments);
  if (attached) {
    if (keywords && isSure(keywords) && strongKeywordKinds.has(keywords.kind)) return keywords;
    return attached;
  }
  if (keywords && isSure(keywords)) return keywords;

  const short = text.length <= shortFollowUpCharacters && text.split("\n").length <= 3;
  if (short && !keywords && signals.recentArtifact)
    return { kind: kindOfArtifact(signals.recentArtifact), rule: "recent_artifact", confidence: 0.8 };
  if (short && !keywords && signals.previousKind)
    return { kind: signals.previousKind, rule: "follow_up", confidence: 0.8 };
  if (keywords) return keywords;
  if (text.length <= shortQuestionCharacters && text.split("\n").length <= 2)
    return { kind: "quick", rule: "short_question", confidence: looksLikeQuestion(text) ? 0.8 : 0.6 };
  return { kind: "writing", rule: "unclear", confidence: text.length >= longRequestCharacters ? 0.5 : 0.45 };
}

export function defaultTier(kind: TaskKind): ModelTier {
  switch (kind) {
    case "quick":
    case "voice":
      return "fast";
    case "writing":
    case "reading":
    case "research":
      return "balanced";
    case "analysis":
    case "slides_design":
    case "code":
      return "capable";
  }
}

export function needsTools(kind: TaskKind): boolean {
  switch (kind) {
    case "analysis":
    case "slides_design":
    case "code":
    case "research":
      return true;
    case "quick":
    case "writing":
    case "reading":
    case "voice":
      return false;
  }
}

export function personJobFor(kind: TaskKind): AiJob | null {
  switch (kind) {
    case "code":
      return "code";
    case "research":
      return "research";
    case "voice":
      return "voice";
    case "quick":
    case "writing":
    case "analysis":
    case "slides_design":
    case "reading":
      return null;
  }
}

export function personChoices(jobs: AiJobs): TaskChoices {
  const choices: TaskChoices = {};
  for (const kind of taskKinds) {
    const job = personJobFor(kind);
    const selection = job ? jobs[job] : null;
    if (selection && !isAuto(selection)) choices[kind] = selection;
  }
  return choices;
}

export type AutoNeeds = { images: boolean; tools: boolean };

export type AutoPick = {
  model: ModelSelection;
  label: string;
  source: AutoSource;
  tier: ModelTier;
};

export type AutoChoice = { pick: AutoPick | null; skipped: SkippedModel[] };

function allowedByCompany(source: ConnectionKind, bring: AutoPolicy["bring"]): boolean {
  switch (source) {
    case "plan":
      return bring.ownPlans;
    case "api_key":
      return bring.ownApiKeys;
    case "local":
      return bring.localModels;
    case "company":
      return true;
  }
}

function skipReason(candidate: AutoCandidate, needs: AutoNeeds, bring: AutoPolicy["bring"]): SkipReason | null {
  if (!allowedByCompany(candidate.source, bring)) return "company_policy";
  switch (candidate.status) {
    case "limited":
      return candidate.source === "company" ? "company_limit" : "plan_limit";
    case "error":
      return "unavailable";
    case "ready":
    case "checking":
      break;
  }
  if (candidate.spend === "blocked") return candidate.source === "company" ? "company_limit" : "spend_limit";
  if (needs.images && !candidate.supportsImages) return "no_images";
  if (needs.tools && !candidate.supportsTools) return "no_tools";
  return null;
}

const tierPreference: Record<ModelTier, readonly (ModelTier | null)[]> = {
  capable: ["capable", "balanced", null, "fast"],
  balanced: ["balanced", "capable", null, "fast"],
  fast: ["fast", "balanced", null, "capable"],
};

function tierRank(wanted: ModelTier, candidate: AutoCandidate): number {
  const rank = tierPreference[wanted].indexOf(modelTier(candidate.modelId));
  return candidate.recommended && modelTier(candidate.modelId) === null ? rank - 0.5 : rank;
}

function sameModel(candidate: AutoCandidate, selection: ModelSelection): boolean {
  return candidate.connectionId === selection.connectionId && candidate.modelId === selection.modelId;
}

export function chooseAutoModel(input: {
  kind: TaskKind;
  needs: AutoNeeds;
  candidates: readonly AutoCandidate[];
  policy: AutoPolicy;
}): AutoChoice {
  const { kind, needs, candidates, policy } = input;
  const wanted = defaultTier(kind);
  const skipped: SkippedModel[] = [];
  const skip = (model: ModelSelection, label: string, reason: SkipReason) => {
    if (skipped.length >= maxSkippedModels) return;
    if (skipped.some((item) => item.model.connectionId === model.connectionId && item.model.modelId === model.modelId))
      return;
    skipped.push({ model, label, reason });
  };
  const choices: { source: AutoSource; selection: ModelSelection | undefined }[] = [
    { source: "company", selection: policy.company[kind] },
    { source: "person", selection: policy.person[kind] },
  ];
  for (const { source, selection } of choices) {
    if (!selection) continue;
    const candidate = candidates.find((item) => sameModel(item, selection));
    if (!candidate) {
      skip(selection, selection.modelId, "not_offered");
      continue;
    }
    const reason = skipReason(candidate, needs, policy.bring);
    if (reason) {
      skip(selection, candidate.label, reason);
      continue;
    }
    return {
      pick: { model: selection, label: candidate.label, source, tier: modelTier(candidate.modelId) ?? wanted },
      skipped,
    };
  }

  const usable = candidates.filter((candidate) => skipReason(candidate, needs, policy.bring) === null);
  const ranked = [...usable].sort(
    (a, b) =>
      tierRank(wanted, a) - tierRank(wanted, b) ||
      Number(a.spend === "warning") - Number(b.spend === "warning") ||
      a.order - b.order,
  );
  const best = ranked[0];
  if (best) {
    for (const candidate of candidates) {
      if (tierRank(wanted, candidate) >= tierRank(wanted, best)) continue;
      const reason = skipReason(candidate, needs, policy.bring);
      if (reason) skip({ connectionId: candidate.connectionId, modelId: candidate.modelId }, candidate.label, reason);
    }
    return {
      pick: {
        model: { connectionId: best.connectionId, modelId: best.modelId },
        label: best.label,
        source: "default",
        tier: modelTier(best.modelId) ?? wanted,
      },
      skipped,
    };
  }
  for (const candidate of candidates) {
    const reason = skipReason(candidate, needs, policy.bring);
    if (reason) skip({ connectionId: candidate.connectionId, modelId: candidate.modelId }, candidate.label, reason);
  }
  return { pick: null, skipped };
}

export function autoKindKey(kind: TaskKind): MessageKey {
  return `auto.kind.${kind}`;
}

export function autoRuleKey(rule: AutoRule): MessageKey {
  return `auto.rule.${rule}`;
}

export function autoSkipKey(reason: SkipReason): MessageKey {
  return `auto.skipped.${reason}`;
}

export function autoSourceKey(source: AutoSource, tier: ModelTier): MessageKey {
  switch (source) {
    case "company":
      return "auto.source.company";
    case "person":
      return "auto.source.person";
    case "default":
      return `auto.tier.${tier}`;
  }
}
