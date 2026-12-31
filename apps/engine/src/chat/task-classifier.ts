import {
  TaskClassification,
  costMicros,
  maxClassifierReasonLength,
  modelTier,
  type AutoCandidate,
  type AutoPolicy,
  type ConnectionKind,
  type ModelSelection,
  type TurnSignals,
} from "@polen/shared";
import type { ConnectionService } from "../connections/service.ts";
import type { UsageRecorder } from "../usage/recorder.ts";
import type { TaskClassifier } from "./auto-router.ts";

const maxMessageCharacters = 2000;

export const classifierSystemPrompt = [
  "You sort one chat message into the kind of work it asks for, so the right model answers it.",
  "Kinds: quick (a short factual question), writing (texts, e-mails, summaries, translations), analysis (numbers, data, spreadsheets, charts), slides_design (slides, decks, visual design, screens), code (programming), research (needs fresh facts from the web), reading (reading an attached image or file), voice (a dictated message).",
  'Reply with one JSON object and nothing else: {"kind": "<kind>", "confidence": <0 to 1>, "reason": "<one short sentence>"}.',
  "Write the reason in the language of the message, under 120 characters, without quoting the message.",
].join("\n");

const fastSources: ReadonlySet<ConnectionKind> = new Set(["company", "api_key", "local"]);

function escapeText(value: string): string {
  return value.replace(/[<>&]/g, (character) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[character] ?? character);
}

export function classifierInput(signals: TurnSignals): string {
  const facts = [
    `attachments: ${signals.attachments.length > 0 ? signals.attachments.join(", ") : "none"}`,
    `selected artifact: ${signals.selection ?? "none"}`,
    `artifact in the chat: ${signals.recentArtifact ?? "none"}`,
    `web search: ${signals.webSearch ? "on" : "off"}`,
    `earlier messages: ${signals.historyTurns}`,
    `previous kind: ${signals.previousKind ?? "none"}`,
  ];
  return [
    `<message>${escapeText(signals.text.slice(0, maxMessageCharacters))}</message>`,
    `<signals>${facts.join("; ")}</signals>`,
  ].join("\n");
}

export function parseClassification(text: string): TaskClassification | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const fields = raw as Record<string, unknown>;
  const parsed = TaskClassification.safeParse({
    kind: fields.kind,
    confidence: fields.confidence,
    reason: typeof fields.reason === "string" ? fields.reason.slice(0, maxClassifierReasonLength) : fields.reason,
  });
  return parsed.success ? parsed.data : null;
}

function usableForClassifier(candidate: AutoCandidate, bring: AutoPolicy["bring"]): boolean {
  if (!fastSources.has(candidate.source)) return false;
  if (candidate.status !== "ready" || candidate.spend === "blocked") return false;
  if (candidate.source === "api_key" && !bring.ownApiKeys) return false;
  if (candidate.source === "local" && !bring.localModels) return false;
  return candidate.source === "local" || modelTier(candidate.modelId) === "fast";
}

export function classifierModel(input: {
  candidates: readonly AutoCandidate[];
  policy: AutoPolicy;
  preferred: ModelSelection | null;
}): AutoCandidate | null {
  const usable = input.candidates.filter((candidate) => usableForClassifier(candidate, input.policy.bring));
  const preferred = input.preferred;
  const chosen = preferred
    ? usable.find(
        (candidate) => candidate.connectionId === preferred.connectionId && candidate.modelId === preferred.modelId,
      )
    : undefined;
  if (chosen) return chosen;
  const sourceRank = (candidate: AutoCandidate) => (candidate.source === "local" ? 1 : 0);
  return (
    [...usable].sort(
      (a, b) =>
        sourceRank(a) - sourceRank(b) ||
        Number(a.spend === "warning") - Number(b.spend === "warning") ||
        a.order - b.order,
    )[0] ?? null
  );
}

export function modelTaskClassifier(options: {
  connections: ConnectionService;
  recorder: UsageRecorder;
  preferred: () => Promise<ModelSelection | null>;
}): TaskClassifier {
  const { connections, recorder } = options;
  return async ({ conversationId, signals, candidates, policy, signal }) => {
    const model = classifierModel({ candidates, policy, preferred: await options.preferred() });
    if (!model) return null;
    const connection = await connections.get(model.connectionId);
    const option = await connections.findModel(model.connectionId, model.modelId);
    if (!connection || !option) return null;
    const adapter = connections.adapterFor(connection);
    let text = "";
    for await (const event of adapter.stream({
      modelId: model.modelId,
      system: classifierSystemPrompt,
      turns: [{ role: "user", blocks: [{ type: "text", text: classifierInput(signals) }], seq: 0 }],
      pendingRounds: [],
      tools: [],
      effort: null,
      supportsEffort: false,
      webSearch: false,
      conversationId: `${conversationId}-route`,
      toolBridge: null,
      signal,
    })) {
      if (event.type === "text") text += event.text;
      if (event.type === "usage")
        await recorder.record({
          connectionId: model.connectionId,
          modelId: model.modelId,
          purpose: "route",
          inputTokens: event.inputTokens,
          outputTokens: event.outputTokens,
          costMicros:
            event.costUsd !== null
              ? Math.round(event.costUsd * 1_000_000)
              : costMicros(
                  event.inputTokens,
                  event.outputTokens,
                  option.inputPerMillionUsd,
                  option.outputPerMillionUsd,
                ),
        });
    }
    return parseClassification(text);
  };
}
