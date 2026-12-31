import { createHash } from "node:crypto";
import {
  ArtifactKind,
  chooseAutoModel,
  classifyByRules,
  isSure,
  needsTools,
  openBring,
  routingAttachmentKind,
  type AutoCandidate,
  type AutoDecision,
  type AutoPolicy,
  type ClassifiedBy,
  type KindReason,
  type ModelSelection,
  type SpendState,
  type TaskClassification,
  type TaskKind,
  type TurnSignals,
} from "@polen/shared";
import type { ConnectionService } from "../connections/service.ts";
import type { ChatRepository } from "./repository.ts";

export type AutoTurn = {
  conversationId: string;
  incognito: boolean;
  text: string;
  attachments: { name: string; mime: string }[];
  selectionArtifactId: string | null;
  webSearch: boolean;
  dictated: boolean;
};

export type TaskClassifier = (input: {
  conversationId: string;
  signals: TurnSignals;
  candidates: AutoCandidate[];
  policy: AutoPolicy;
  signal: AbortSignal;
}) => Promise<TaskClassification | null>;

export type AutoHooks = {
  policy: () => Promise<AutoPolicy>;
  spend: () => Promise<ReadonlyMap<string, SpendState>>;
  classify: TaskClassifier | null;
  artifactKind: (artifactId: string) => Promise<ArtifactKind | null>;
};

export type AutoOutcome =
  { ok: true; model: ModelSelection; decision: AutoDecision } | { ok: false; code: "no_connection" | "spend_limit" };

type Classified = { kind: TaskKind; confidence: number; classifiedBy: ClassifiedBy; reason: KindReason };

export const classifierBudgetMs = 800;
const cacheLimit = 200;
const cacheTtlMs = 10 * 60_000;

const noHooks: AutoHooks = {
  policy: async () => ({ company: {}, person: {}, bring: openBring }),
  spend: async () => new Map(),
  classify: null,
  artifactKind: async () => null,
};

export class AutoRouter {
  private readonly connections: ConnectionService;
  private readonly repository: ChatRepository;
  private hooks: AutoHooks = noHooks;
  private readonly cache = new Map<string, { classified: Classified; at: number }>();
  private readonly now: () => number;

  private readonly budgetMs: number;

  constructor(options: {
    connections: ConnectionService;
    repository: ChatRepository;
    now?: () => number;
    budgetMs?: number;
  }) {
    this.connections = options.connections;
    this.repository = options.repository;
    this.now = options.now ?? Date.now;
    this.budgetMs = options.budgetMs ?? classifierBudgetMs;
  }

  use(hooks: Partial<AutoHooks>): void {
    this.hooks = { ...this.hooks, ...hooks };
  }

  async decide(turn: AutoTurn): Promise<AutoOutcome> {
    const [signals, candidates, policy] = await Promise.all([
      this.signals(turn),
      this.candidates(),
      this.hooks.policy(),
    ]);
    const classified = await this.classify(turn, signals, candidates, policy);
    const choice = chooseAutoModel({
      kind: classified.kind,
      needs: { images: signals.attachments.includes("image"), tools: needsTools(classified.kind) },
      candidates,
      policy,
    });
    if (!choice.pick) {
      const spent = choice.skipped.some((item) => item.reason === "spend_limit");
      return { ok: false, code: spent ? "spend_limit" : "no_connection" };
    }
    return {
      ok: true,
      model: choice.pick.model,
      decision: {
        ...classified,
        source: choice.pick.source,
        tier: choice.pick.tier,
        skipped: choice.skipped,
      },
    };
  }

  async ruleKind(turn: AutoTurn): Promise<TaskKind> {
    return classifyByRules(await this.signals(turn)).kind;
  }

  private async signals(turn: AutoTurn): Promise<TurnSignals> {
    const history = await this.repository.listMessages(turn.conversationId);
    const answers = history.filter((message) => message.role === "assistant" && message.status !== "streaming");
    const last = answers.at(-1);
    const recentArtifact = [...(last?.parts ?? [])]
      .reverse()
      .map((part) => (part.type === "artifact" ? ArtifactKind.safeParse(part.kind) : null))
      .find((parsed) => parsed?.success);
    const selection = turn.selectionArtifactId ? await this.hooks.artifactKind(turn.selectionArtifactId) : null;
    return {
      text: turn.text,
      attachments: turn.attachments.flatMap((file) => {
        const kind = routingAttachmentKind(file);
        return kind ? [kind] : [];
      }),
      selection,
      recentArtifact: recentArtifact?.success ? recentArtifact.data : null,
      webSearch: turn.webSearch,
      dictated: turn.dictated,
      historyTurns: history.filter((message) => message.role === "user").length,
      previousKind: [...answers].reverse().find((message) => message.auto)?.auto?.kind ?? null,
    };
  }

  private async candidates(): Promise<AutoCandidate[]> {
    const [connections, models, spend] = await Promise.all([
      this.connections.list(),
      this.connections.models(),
      this.hooks.spend(),
    ]);
    return models.flatMap((model) => {
      const order = connections.findIndex((connection) => connection.id === model.connectionId);
      const connection = connections[order];
      if (!connection) return [];
      return [
        {
          connectionId: model.connectionId,
          modelId: model.modelId,
          label: model.label,
          source: connection.kind,
          status: connection.status,
          spend: spend.get(connection.id) ?? "none",
          supportsImages: model.supportsImages,
          supportsTools: model.supportsTools,
          recommended: model.recommended,
          order,
        },
      ];
    });
  }

  private async classify(
    turn: AutoTurn,
    signals: TurnSignals,
    candidates: AutoCandidate[],
    policy: AutoPolicy,
  ): Promise<Classified> {
    const rules = classifyByRules(signals);
    const fromRules = (classifiedBy: ClassifiedBy): Classified => ({
      kind: rules.kind,
      confidence: rules.confidence,
      classifiedBy,
      reason: { by: "rule", rule: rules.rule },
    });
    const classify = this.hooks.classify;
    if (isSure(rules) || turn.incognito || !classify) return fromRules("rules");

    const key = cacheKey(turn);
    const cached = this.cache.get(key);
    if (cached && this.now() - cached.at < cacheTtlMs) return cached.classified;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.budgetMs);
    const expired = new Promise<null>((resolve) =>
      controller.signal.addEventListener("abort", () => resolve(null), { once: true }),
    );
    const answer = await Promise.race([
      classify({ conversationId: turn.conversationId, signals, candidates, policy, signal: controller.signal }).catch(
        () => null,
      ),
      expired,
    ]).finally(() => {
      clearTimeout(timer);
      controller.abort();
    });
    const classified: Classified = answer
      ? {
          kind: answer.kind,
          confidence: answer.confidence,
          classifiedBy: "model",
          reason: { by: "model", text: answer.reason },
        }
      : fromRules("rules_fallback");
    if (answer) this.remember(key, classified);
    return classified;
  }

  private remember(key: string, classified: Classified): void {
    this.cache.delete(key);
    this.cache.set(key, { classified, at: this.now() });
    while (this.cache.size > cacheLimit) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }
}

function cacheKey(turn: AutoTurn): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        turn.conversationId,
        turn.text,
        turn.attachments.map((file) => [file.name, file.mime]),
        turn.selectionArtifactId,
        turn.webSearch,
        turn.dictated,
      ]),
    )
    .digest("hex");
}
