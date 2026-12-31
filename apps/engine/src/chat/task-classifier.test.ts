import { describe, expect, it } from "vitest";
import { openBring, type AutoCandidate, type AutoPolicy, type TurnSignals } from "@polen/shared";
import type { ConnectionService } from "../connections/service.ts";
import { openDatabase } from "../db/client.ts";
import { usageEvents } from "../db/schema.ts";
import type { ProviderAdapter, ProviderEvent, ProviderRequest } from "../providers/types.ts";
import { UsageRecorder } from "../usage/recorder.ts";
import { classifierInput, classifierModel, modelTaskClassifier, parseClassification } from "./task-classifier.ts";

const signals: TurnSignals = {
  text: "Compare <b>churn</b> by plan",
  attachments: ["spreadsheet"],
  selection: null,
  recentArtifact: "deck",
  webSearch: false,
  dictated: false,
  historyTurns: 3,
  previousKind: "analysis",
};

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

const policy: AutoPolicy = { company: {}, person: {}, bring: openBring };

describe("parseClassification", () => {
  it("reads the JSON answer", () => {
    expect(parseClassification('{"kind":"analysis","confidence":0.82,"reason":"Asks for a comparison."}')).toEqual({
      kind: "analysis",
      confidence: 0.82,
      reason: "Asks for a comparison.",
    });
  });

  it("reads JSON wrapped in prose or a code fence, and ignores extra fields", () => {
    const text = 'Sure.\n```json\n{"kind":"code","confidence":1,"reason":"A bug.","extra":true}\n```';
    expect(parseClassification(text)).toEqual({ kind: "code", confidence: 1, reason: "A bug." });
  });

  it("cuts a long reason", () => {
    const parsed = parseClassification(JSON.stringify({ kind: "writing", confidence: 0.7, reason: "x".repeat(400) }));
    expect(parsed?.reason).toHaveLength(160);
  });

  it("refuses an unknown kind, a confidence out of range and broken JSON", () => {
    expect(parseClassification('{"kind":"dance","confidence":0.9,"reason":"No."}')).toBeNull();
    expect(parseClassification('{"kind":"code","confidence":3,"reason":"No."}')).toBeNull();
    expect(parseClassification('{"kind":"code",')).toBeNull();
    expect(parseClassification("no json here")).toBeNull();
  });
});

describe("classifierInput", () => {
  it("escapes the message and lists the signals", () => {
    const input = classifierInput(signals);
    expect(input).toContain("<message>Compare &lt;b&gt;churn&lt;/b&gt; by plan</message>");
    expect(input).toContain("attachments: spreadsheet");
    expect(input).toContain("artifact in the chat: deck");
    expect(input).toContain("previous kind: analysis");
  });
});

describe("classifierModel", () => {
  it("uses the model the person chose for titles when it is quick to call", () => {
    const chosen = classifierModel({
      candidates: [candidate("key", "claude-haiku-5-5"), candidate("key", "gpt-5-mini", { order: 0 })],
      policy,
      preferred: { connectionId: "key", modelId: "gpt-5-mini" },
    });
    expect(chosen?.modelId).toBe("gpt-5-mini");
  });

  it("never uses a plan, whose command line is too slow, nor a strong model", () => {
    expect(
      classifierModel({
        candidates: [candidate("plan", "claude-haiku-5-5", { source: "plan" }), candidate("key", "claude-opus-5-5")],
        policy,
        preferred: { connectionId: "plan", modelId: "claude-haiku-5-5" },
      }),
    ).toBeNull();
  });

  it("prefers a fast company or key model over a local one, and skips blocked keys", () => {
    const chosen = classifierModel({
      candidates: [
        candidate("ollama", "llama3.3", { source: "local", order: 0 }),
        candidate("key", "claude-haiku-5-5", { spend: "blocked", order: 1 }),
        candidate("company-northwind01", "gpt-5-mini", { source: "company", order: 2 }),
      ],
      policy,
      preferred: null,
    });
    expect(chosen?.connectionId).toBe("company-northwind01");
  });

  it("follows the company's policy on keys and local models", () => {
    expect(
      classifierModel({
        candidates: [candidate("key", "claude-haiku-5-5"), candidate("ollama", "llama3.3", { source: "local" })],
        policy: { ...policy, bring: { ownPlans: true, ownApiKeys: false, localModels: false } },
        preferred: null,
      }),
    ).toBeNull();
  });
});

describe("modelTaskClassifier", () => {
  it("asks the quick model, records what it cost as routing and returns the kind", async () => {
    const { db } = await openDatabase({ memory: true });
    const requests: ProviderRequest[] = [];
    const adapter: ProviderAdapter = {
      runsOwnTools: false,
      async *stream(request): AsyncGenerator<ProviderEvent> {
        requests.push(request);
        yield { type: "text", text: '{"kind":"analysis",' };
        yield { type: "text", text: '"confidence":0.9,"reason":"Compares numbers."}' };
        yield { type: "usage", inputTokens: 210, outputTokens: 18, costUsd: null };
        yield { type: "stop", reason: "end" };
      },
      listModels: async () => [],
      check: async () => ({ ok: true, account: null }),
    };
    const connections = {
      get: async () => ({ id: "key", provider: "anthropic", kind: "api_key" }),
      findModel: async () => ({ inputPerMillionUsd: 1, outputPerMillionUsd: 5 }),
      adapterFor: () => adapter,
    } as unknown as ConnectionService;
    const classify = modelTaskClassifier({
      connections,
      recorder: new UsageRecorder(db),
      preferred: async () => null,
    });

    const answer = await classify({
      conversationId: "cnv_1",
      signals,
      candidates: [candidate("key", "claude-haiku-5-5")],
      policy,
      signal: new AbortController().signal,
    });

    expect(answer).toEqual({ kind: "analysis", confidence: 0.9, reason: "Compares numbers." });
    expect(requests[0]).toMatchObject({ modelId: "claude-haiku-5-5", tools: [], webSearch: false });
    const [usage] = await db.select().from(usageEvents);
    expect(usage).toMatchObject({ purpose: "route", inputTokens: 210, outputTokens: 18, costMicros: 300 });
  });

  it("returns nothing when no quick model is there", async () => {
    const { db } = await openDatabase({ memory: true });
    const classify = modelTaskClassifier({
      connections: {} as ConnectionService,
      recorder: new UsageRecorder(db),
      preferred: async () => null,
    });
    expect(
      await classify({
        conversationId: "cnv_1",
        signals,
        candidates: [candidate("plan", "claude-haiku-5-5", { source: "plan" })],
        policy,
        signal: new AbortController().signal,
      }),
    ).toBeNull();
  });
});
