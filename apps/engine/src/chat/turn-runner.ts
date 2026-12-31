import {
  chooseEffort,
  costMicros,
  modelTier,
  type Effort,
  type McpAppRef,
  type MessagePart,
  type ModelOption,
  type ModelSelection,
  type NoticePart,
  type CompactionPart,
  type TaskKind,
  type ToolImage,
  type Usage,
} from "@polen/shared";
import type { ConnectionService } from "../connections/service.ts";
import type { FileService } from "../files/service.ts";
import {
  ProviderError,
  type ProviderAdapter,
  type ProviderErrorCode,
  type ProviderEvent,
  type ProviderRound,
  type ProviderTool,
  type ProviderTurn,
} from "../providers/types.ts";
import type { BridgeCallbacks, ToolBridge } from "../tools/bridge.ts";
import type { UsageRecorder } from "../usage/recorder.ts";
import { collectSummary, summaryTurn, summaryWithLatestRequest, withCompactionRequest } from "./compaction.ts";
import {
  compactionThreshold,
  cutToolOutput,
  fittedForSummary,
  maxToolOutputChars,
  roundTokens,
  summaryInputLimit,
  textTokens,
  turnsTokens,
} from "./context-size.ts";
import { pickFallback } from "./fallback.ts";
import { buildTurns } from "./history.ts";
import { LivePreviews, type ToolPreviewContext, type ToolPreviewer } from "./live-previews.ts";
import { LiveDrafts, droppedDraft, withoutDrafts, type ToolDrafter } from "./live-drafts.ts";
import { PromptPrefixes, type PromptPrefix } from "./prompt-prefix.ts";
import { limitedImages, roundsWithRecentImages } from "./tool-images.ts";
import { shownCall, withToolGateway } from "./tool-gateway.ts";
import { publicMessage, type ChatRepository, type StoredMessage } from "./repository.ts";
import type { StreamHub } from "./stream-hub.ts";

export type ToolHandler = {
  definition: ProviderTool;
  label?: string;
  deferred?: boolean;
  gated?: boolean;
  quiet?: boolean;
  readOnly?: boolean;
  run: (
    input: unknown,
    context: { conversationId: string; signal: AbortSignal },
  ) => Promise<{
    output: string;
    isError: boolean;
    images?: ToolImage[];
    parts?: MessagePart[];
    revealDeferred?: boolean;
    design?: boolean;
    addTools?: ToolHandler[];
    app?: McpAppRef;
  }>;
  preview?: (context: ToolPreviewContext) => ToolPreviewer;
  draft?: ToolDrafter;
};

export type TurnGuardVerdict = { block: string } | { notice: NoticePart } | null;

export type EndedTurn = {
  conversationId: string;
  messageId: string;
  status: "done" | "error" | "stopped";
  startedAt: number;
  endedAt: number;
  modelCalls: number | null;
  inputTokens: number;
  parts: MessagePart[];
};

export type TurnEndListener = (turn: EndedTurn) => Promise<void>;

export type FinalPartsFilter = (
  conversationId: string,
  parts: MessagePart[],
  messageId: string,
) => Promise<MessagePart[]>;

export type HistoryShaper = (history: StoredMessage[]) => StoredMessage[];

export type TurnGuard = (input: { conversationId: string; model: ModelSelection }) => Promise<TurnGuardVerdict>;

export type ToolOutputFilter = (text: string) => { text: string; hidden: number };

class TurnBlockedError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export type TurnBridgeContext = BridgeCallbacks & {
  tools: ToolHandler[];
};

export type AdapterResolver = (
  conversationId: string,
  connection: Parameters<ConnectionService["adapterFor"]>[0],
  turn?: TurnBridgeContext,
) => Promise<ProviderAdapter | null>;

export type TurnOptions = {
  conversationId: string;
  assistant: StoredMessage;
  model: ModelSelection;
  effort: Effort | null;
  thinking?: { kind: TaskKind | null };
  webSearch: boolean;
  system: string;
  context?: string;
  tools: ToolHandler[];
  allowFallback: boolean;
  autoChosen?: boolean;
  preferredFallbacks: ModelSelection[];
  withhold?: (toolName: string) => boolean;
  shapeHistory?: HistoryShaper;
  freshSession?: boolean;
};

const maxToolRounds = 200;
const maxCompactionsPerTurn = 3;
const saveEveryMs = 400;

export class TurnRunner {
  private readonly repository: ChatRepository;
  private readonly connections: ConnectionService;
  private readonly files: FileService;
  private readonly hub: StreamHub;
  private readonly usage: UsageRecorder;
  private readonly bridge: ToolBridge;
  private readonly baseUrl: () => string;
  private readonly running = new Map<string, AbortController>();
  private unsaved = 0;
  private readonly guards: TurnGuard[] = [];
  private readonly prefixes = new PromptPrefixes();
  private readonly resolvers: AdapterResolver[] = [];
  private readonly endListeners: TurnEndListener[] = [];
  private readonly finalPartsFilters: FinalPartsFilter[] = [];
  private readonly outputFilters: ToolOutputFilter[] = [];

  constructor(options: {
    repository: ChatRepository;
    connections: ConnectionService;
    files: FileService;
    hub: StreamHub;
    usage: UsageRecorder;
    bridge: ToolBridge;
    baseUrl: () => string;
  }) {
    this.bridge = options.bridge;
    this.baseUrl = options.baseUrl;
    this.repository = options.repository;
    this.connections = options.connections;
    this.files = options.files;
    this.hub = options.hub;
    this.usage = options.usage;
  }

  private notePrefix(conversationId: string, prefix: PromptPrefix): void {
    const changed = this.prefixes.changes(conversationId, prefix);
    if (changed.length > 0)
      console.warn(`The start of the prompt changed in ${conversationId} on ${prefix.model}: ${changed.join(", ")}`);
  }

  addGuard(guard: TurnGuard): void {
    this.guards.push(guard);
  }

  addOutputFilter(filter: ToolOutputFilter): void {
    this.outputFilters.push(filter);
  }

  filtered(output: string): string {
    let text = output;
    for (const filter of this.outputFilters) text = filter(text).text;
    return text;
  }

  addAdapterResolver(resolver: AdapterResolver): void {
    this.resolvers.push(resolver);
  }

  onTurnEnd(listener: TurnEndListener): void {
    this.endListeners.push(listener);
  }

  addFinalPartsFilter(filter: FinalPartsFilter): void {
    this.finalPartsFilters.push(filter);
  }

  private async adapterFor(
    conversationId: string,
    connection: Parameters<ConnectionService["adapterFor"]>[0],
    turn?: TurnBridgeContext,
  ): Promise<ProviderAdapter> {
    for (const resolver of this.resolvers) {
      const adapter = await resolver(conversationId, connection, turn);
      if (adapter) return adapter;
    }
    return this.connections.adapterFor(connection);
  }

  isRunning(conversationId: string): boolean {
    for (const key of this.running.keys()) if (key.startsWith(`${conversationId}:`)) return true;
    return false;
  }

  hasActiveTurns(): boolean {
    return this.running.size > 0;
  }

  hasUnsavedTurns(): boolean {
    return this.unsaved > 0;
  }

  stop(conversationId: string): void {
    for (const [key, controller] of this.running) if (key.startsWith(`${conversationId}:`)) controller.abort();
  }

  private async designModelNotice(model: ModelSelection, label: string | null): Promise<NoticePart | null> {
    if (modelTier(model.modelId) !== "fast") return null;
    const strong = (await this.connections.models()).filter((option) => modelTier(option.modelId) !== "fast");
    const ranked = [
      ...strong.filter((option) => option.connectionId === model.connectionId),
      ...strong.filter((option) => option.connectionId !== model.connectionId),
    ];
    const better =
      ranked.find((option) => option.recommended) ??
      ranked.find((option) => modelTier(option.modelId) === "capable") ??
      ranked.find((option) => modelTier(option.modelId) === "balanced");
    if (!better) return null;
    return {
      type: "notice",
      code: "design_model",
      fromLabel: label ?? model.modelId,
      toLabel: better.label,
      resetsAt: null,
    };
  }

  async run(options: TurnOptions): Promise<void> {
    this.unsaved += 1;
    try {
      await this.runAndSave(options);
    } finally {
      this.unsaved -= 1;
    }
  }

  private async runAndSave(options: TurnOptions): Promise<void> {
    const startedAt = Date.now();
    const controller = new AbortController();
    const key = `${options.conversationId}:${options.assistant.id}`;
    this.running.set(key, controller);
    const builder = new PartsBuilder(options.conversationId, options.assistant.id, this.hub);
    const rounds: ProviderRound[] = [];
    const totals = { inputTokens: 0, outputTokens: 0, costMicros: 0 as number | null };
    const calls = { counted: 0, unknown: false };
    let model = options.model;
    let option = await this.connections.findModel(model.connectionId, model.modelId);
    let connection = await this.connections.get(model.connectionId);
    let status: "done" | "error" | "stopped" = "done";
    let errorCode: string | null = null;
    const saver = setInterval(() => void this.repository.saveParts(options.assistant.id, builder.parts), saveEveryMs);
    let designNoted = false;
    const noteDesign = async () => {
      if (designNoted) return;
      designNoted = true;
      const notice = await this.designModelNotice(model, option?.label ?? null);
      if (notice) builder.addNotice(notice);
    };
    const withDesignNote = (tool: ToolHandler): ToolHandler => ({
      ...tool,
      run: async (input, context) => {
        const ran = await tool.run(input, context);
        const result = { ...ran, output: cutToolOutput(this.filtered(ran.output), maxToolOutputChars) };
        if (result.design && !result.isError) await noteDesign();
        return limitedImages(result, option?.supportsImages === true);
      },
    });
    const tools: ToolHandler[] = options.tools.map(withDesignNote);
    let announcesTools = false;
    let announced = 0;
    const previews = new LivePreviews({
      conversationId: options.conversationId,
      messageId: options.assistant.id,
      hub: this.hub,
      tools,
      signal: controller.signal,
      started: (id, name) => {
        const handler = tools.find((tool) => tool.definition.name === name);
        if (!announcesTools || !handler || handler.quiet || builder.hasTool(id)) return;
        announced += 1;
        builder.upsertTool({
          id,
          name,
          title: null,
          ...(handler.label ? { label: handler.label } : {}),
          input: {},
          status: "running",
          output: null,
        });
      },
    });
    const drafts = new LiveDrafts({
      tools,
      target: {
        place: (key, part) => builder.placeDraft(key, part),
        settle: (key, part) => builder.settleDraft(key, part),
      },
    });
    const bridgeCallbacks: BridgeCallbacks = {
      onCall: (event) => builder.upsertTool({ ...event, title: null }),
      onParts: async (parts) => {
        for (const part of drafts.settleByParts(parts)) builder.addPart(part);
        previews.settleByParts(parts);
        await this.repository.saveParts(options.assistant.id, builder.parts).catch(() => undefined);
      },
    };
    const turnBridge: TurnBridgeContext = { tools, ...bridgeCallbacks };
    const bridgeSession =
      tools.length > 0
        ? this.bridge.open({
            tools,
            conversationId: options.conversationId,
            signal: controller.signal,
            ...bridgeCallbacks,
          })
        : null;

    try {
      if (!option || !connection) throw new ProviderError("bad_request", { detail: "no_connection" });
      const history = (await this.repository.listMessages(options.conversationId)).filter(
        (message) => message.seq < options.assistant.seq,
      );
      let turns = await buildTurns(options.shapeHistory?.(history) ?? history, this.files);
      let adapter: ProviderAdapter = await this.adapterFor(options.conversationId, connection, turnBridge);
      let toolRounds = 0;
      let lastPromptTokens = 0;
      let sentFrom = 0;
      let compactions = 0;
      let deferredRevealed = false;
      const available = () => tools.filter((tool) => deferredRevealed || !tool.deferred);
      const offered = () => withToolGateway(available(), available);
      const recordUsage = async (event: Extract<ProviderEvent, { type: "usage" }>) => {
        calls.counted += event.calls ?? 1;
        if (adapter.runsOwnTools && event.calls === undefined) calls.unknown = true;
        totals.inputTokens += event.inputTokens;
        totals.outputTokens += event.outputTokens;
        const cost =
          event.costUsd !== null
            ? Math.round(event.costUsd * 1_000_000)
            : costMicros(
                event.inputTokens,
                event.outputTokens,
                option?.inputPerMillionUsd ?? null,
                option?.outputPerMillionUsd ?? null,
              );
        totals.costMicros = totals.costMicros === null || cost === null ? null : totals.costMicros + cost;
        await this.usage.record({
          connectionId: model.connectionId,
          modelId: model.modelId,
          purpose: "chat",
          inputTokens: event.inputTokens,
          outputTokens: event.outputTokens,
          costMicros: cost,
        });
      };
      const summarizeSoFar = async (): Promise<string | null> => {
        const blocked = await this.blockedBy(options.conversationId, model, builder);
        if (blocked) throw new TurnBlockedError(blocked);
        const efforts = option?.efforts ?? [];
        const effort = option ? effortFor(option, options) : null;
        try {
          const pending = rounds.slice(sentFrom);
          const sofar: ProviderTurn[] =
            pending.length > 0
              ? [
                  ...turns,
                  {
                    role: "assistant",
                    rounds: roundsWithRecentImages(pending),
                    seq: options.assistant.seq,
                    connectionId: model.connectionId,
                  },
                ]
              : turns;
          const stream = adapter.stream({
            modelId: model.modelId,
            ...promptFor(adapter, options),
            turns: withCompactionRequest(
              fittedForSummary(sofar, summaryInputLimit(option?.contextTokens ?? null)),
              options.assistant.seq + 1,
            ),
            pendingRounds: [],
            tools: offered().map((tool) => tool.definition),
            effort,
            supportsEffort: efforts.length > 0,
            webSearch: options.webSearch,
            conversationId: options.conversationId,
            toolBridge: null,
            signal: controller.signal,
          });
          const summary = await collectSummary(stream, recordUsage);
          return summary || null;
        } catch (error) {
          if (controller.signal.aborted) throw error;
          return null;
        }
      };
      const compact = async (): Promise<boolean> => {
        if (compactions >= maxCompactionsPerTurn) return false;
        const beforeTurn = rounds.length === 0;
        const at = builder.addCompaction(rounds.length);
        const summary = await summarizeSoFar();
        if (!summary) {
          builder.setCompaction(at, { status: "failed", summary: null });
          return false;
        }
        builder.setCompaction(at, { status: "done", summary });
        await this.repository.saveParts(options.assistant.id, builder.parts).catch(() => undefined);
        compactions += 1;
        const latest = turns.at(-1);
        turns = [
          beforeTurn && latest?.role === "user"
            ? summaryWithLatestRequest(summary, latest)
            : summaryTurn(summary, options.assistant.seq, true),
        ];
        sentFrom = rounds.length;
        lastPromptTokens = 0;
        return true;
      };
      const compactAt = () => compactionThreshold(option?.contextTokens ?? null);
      let compactedForSize = false;

      const historyTokens = turnsTokens(turns) + textTokens(`${options.system}${options.context ?? ""}`);
      if (!adapter.runsOwnTools && turns.length > 1 && historyTokens >= compactAt()) {
        compactedForSize = true;
        await compact();
      }

      while (true) {
        const blocked = await this.blockedBy(options.conversationId, model, builder);
        if (blocked) throw new TurnBlockedError(blocked);
        const partsBefore = builder.parts.length;
        announcesTools = !adapter.runsOwnTools;
        announced = 0;
        const round: ProviderRound = { text: "", toolCalls: [], toolResults: [], native: null };
        let stopReason: "end" | "tool_calls" | "max_tokens" | "refusal" | "pause" = "end";
        if (!adapter.runsOwnTools)
          this.notePrefix(options.conversationId, {
            model: model.modelId,
            effort: effortFor(option, options),
            webSearch: options.webSearch,
            system: promptFor(adapter, options).system,
            tools: offered().map((tool) => tool.definition),
          });
        try {
          const stream = adapter.stream({
            modelId: model.modelId,
            ...promptFor(adapter, options),
            turns,
            pendingRounds: roundsWithRecentImages(rounds.slice(sentFrom)),
            tools: adapter.runsOwnTools ? [] : offered().map((tool) => tool.definition),
            effort: effortFor(option, options),
            supportsEffort: option.efforts.length > 0,
            webSearch: options.webSearch,
            conversationId: options.conversationId,
            toolBridge:
              adapter.runsOwnTools && bridgeSession
                ? { url: `${this.baseUrl()}/mcp/turn/${bridgeSession.sessionId}`, token: bridgeSession.token }
                : null,
            signal: controller.signal,
            ...(options.freshSession ? { freshSession: true } : {}),
          });
          for await (const event of stream) {
            switch (event.type) {
              case "text":
                round.text += event.text;
                builder.appendText(event.text);
                break;
              case "reasoning":
                builder.appendReasoning(event.text);
                break;
              case "activity":
                builder.upsertTool(event);
                break;
              case "source":
                builder.addSource(event.url, event.title);
                break;
              case "tool_call":
                round.toolCalls.push(event.call);
                break;
              case "tool_input":
                previews.input(event.id, event.name, event.delta);
                drafts.input(event.id, event.name, event.delta);
                break;
              case "native":
                round.native = event.native;
                break;
              case "usage":
                lastPromptTokens = event.inputTokens;
                await recordUsage(event);
                break;
              case "usage_window":
                await this.connections.recordUsageWindow(model.connectionId, event.window);
                break;
              case "stop":
                stopReason = event.reason;
                break;
            }
          }
        } catch (error) {
          const providerError =
            error instanceof ProviderError ? error : new ProviderError("unknown", { detail: failureCause(error) });
          const nothingShown = builder.parts.length - announced === partsBefore;
          if (announced > 0) {
            builder.settleOpenTools();
            previews.dispose();
          }
          const historyToShrink = rounds.length > 0 || turns.length > 1;
          if (
            providerError.code === "too_large" &&
            nothingShown &&
            historyToShrink &&
            !compactedForSize &&
            !adapter.runsOwnTools
          ) {
            compactedForSize = true;
            if (await compact()) continue;
          }
          const limited = providerError.code === "limit_reached";
          const unusable = unusableConnectionCode(providerError.code);
          if (unusable) await this.connections.markError(model.connectionId, unusable);
          const switches = limited
            ? options.allowFallback
            : unusable !== null && (options.allowFallback || options.autoChosen === true);
          if (switches && nothingShown) {
            if (limited) await this.connections.markLimited(model.connectionId, providerError.resetsAt);
            const next = await this.nextFallback(options.conversationId, model, options.preferredFallbacks);
            const fromLabel = `${option.label} · ${connection.label}`;
            if (next) {
              const nextConnection = await this.connections.get(next.connectionId);
              if (nextConnection) {
                builder.addNotice({
                  type: "notice",
                  code: limited ? "limit_switched" : "connection_switched",
                  fromLabel,
                  toLabel: `${next.label} · ${nextConnection.label}`,
                  resetsAt: limited ? providerError.resetsAt : null,
                });
                model = { connectionId: next.connectionId, modelId: next.modelId };
                option = next;
                connection = nextConnection;
                adapter = await this.adapterFor(options.conversationId, nextConnection, turnBridge);
                await this.repository.updateConversation(options.conversationId, { model });
                continue;
              }
            }
            if (limited)
              builder.addNotice({
                type: "notice",
                code: "limit_reached",
                fromLabel,
                toLabel: null,
                resetsAt: providerError.resetsAt,
              });
          }
          throw providerError;
        }

        if (stopReason === "refusal") {
          builder.addNotice({ type: "notice", code: "refused", fromLabel: null, toLabel: null, resetsAt: null });
          rounds.push(round);
          break;
        }
        if (stopReason === "pause") {
          rounds.push(round);
          continue;
        }
        if (stopReason !== "tool_calls" || round.toolCalls.length === 0 || adapter.runsOwnTools) {
          rounds.push(round);
          break;
        }
        toolRounds += 1;
        for (const call of round.toolCalls) {
          const handler = offered().find((tool) => tool.definition.name === call.name);
          const shown = shownCall(tools, call.name, call.input);
          const label = shown.label ?? handler?.label;
          const visible = !handler?.quiet;
          if (visible)
            builder.upsertTool({
              id: call.id,
              name: shown.name,
              title: null,
              ...(label ? { label } : {}),
              input: shown.input,
              status: "running",
              output: null,
            });
          if (!handler) {
            previews.settle(call.id, []);
            drafts.settle(call.id, []);
            round.toolResults.push({ toolCallId: call.id, output: `Unknown tool ${call.name}`, isError: true });
            builder.upsertTool({
              id: call.id,
              name: call.name,
              title: null,
              input: call.input,
              status: "error",
              output: null,
            });
            continue;
          }
          const result = await handler
            .run(call.input, { conversationId: options.conversationId, signal: controller.signal })
            .catch((error: unknown) => ({
              output: this.filtered(error instanceof Error ? error.message : "Tool failed"),
              isError: true,
              parts: [],
            }));
          if ("revealDeferred" in result && result.revealDeferred) deferredRevealed = true;
          for (const extra of "addTools" in result ? (result.addTools ?? []) : []) {
            if (options.withhold?.(extra.definition.name)) continue;
            const at = tools.findIndex((tool) => tool.definition.name === extra.definition.name);
            if (at === -1) tools.push(withDesignNote(extra));
            else if (tools[at]?.deferred && !extra.deferred) tools[at] = withDesignNote(extra);
          }
          round.toolResults.push({
            toolCallId: call.id,
            output: result.output,
            isError: result.isError,
            ...("images" in result && result.images?.length ? { images: result.images } : {}),
          });
          if (visible)
            builder.upsertTool({
              id: call.id,
              name: shown.name,
              title: null,
              input: shown.input,
              status: result.isError ? "error" : "done",
              output: result.output.slice(0, 2000),
              ...("app" in result && result.app ? { app: result.app } : {}),
            });
          for (const part of drafts.settle(call.id, result.parts ?? [])) builder.addPart(part);
          previews.settle(call.id, result.parts ?? []);
          if (result.parts?.length)
            await this.repository.saveParts(options.assistant.id, builder.parts).catch(() => undefined);
        }
        rounds.push(round);
        if (toolRounds >= maxToolRounds) {
          builder.addNotice({ type: "notice", code: "step_limit", fromLabel: null, toLabel: null, resetsAt: null });
          break;
        }
        const nextPromptTokens = lastPromptTokens + roundTokens(round);
        if (nextPromptTokens >= compactAt() && !(await compact())) {
          builder.addNotice({ type: "notice", code: "context_full", fromLabel: null, toLabel: null, resetsAt: null });
          break;
        }
      }
    } catch (error) {
      if (controller.signal.aborted || (error instanceof ProviderError && error.code === "aborted")) {
        status = "stopped";
      } else {
        status = "error";
        errorCode = chatErrorCode(error);
        console.error(
          `A turn failed in ${options.conversationId} on ${model.connectionId}/${model.modelId}: ${failureCause(error)}`,
        );
      }
    } finally {
      clearInterval(saver);
      previews.dispose();
      drafts.dispose();
      bridgeSession?.close();
      if (!controller.signal.aborted) controller.abort();
      this.running.delete(key);
    }
    builder.settleOpenTools();

    const usage: Usage | null =
      totals.inputTokens || totals.outputTokens
        ? { inputTokens: totals.inputTokens, outputTokens: totals.outputTokens, costMicros: totals.costMicros }
        : null;
    let finalParts = withoutDrafts(builder.parts);
    for (const filter of this.finalPartsFilters)
      finalParts = await filter(options.conversationId, finalParts, options.assistant.id).catch(() => finalParts);
    await this.repository.finishMessage(options.assistant.id, {
      parts: finalParts,
      rounds,
      status,
      errorCode,
      usage,
      model,
      modelLabel: option?.label ?? null,
      connectionLabel: connection?.label ?? null,
    });
    const finished = await this.repository.getMessage(options.assistant.id);
    if (finished) this.hub.publish(options.conversationId, { type: "message", message: publicMessage(finished) });
    this.hub.publish(options.conversationId, { type: "done", messageId: options.assistant.id, status, errorCode });
    const ended: EndedTurn = {
      conversationId: options.conversationId,
      messageId: options.assistant.id,
      status,
      startedAt,
      endedAt: Date.now(),
      modelCalls: calls.unknown ? null : calls.counted,
      inputTokens: totals.inputTokens,
      parts: finalParts,
    };
    for (const listener of this.endListeners) await listener(ended).catch(() => undefined);
  }

  private async blockedBy(
    conversationId: string,
    model: ModelSelection,
    builder?: PartsBuilder,
  ): Promise<string | null> {
    for (const guard of this.guards) {
      const verdict = await guard({ conversationId, model });
      if (!verdict) continue;
      if ("block" in verdict) return verdict.block;
      builder?.addNotice(verdict.notice);
    }
    return null;
  }

  private async nextFallback(
    conversationId: string,
    current: ModelSelection,
    preferred: ModelSelection[],
  ): Promise<ModelOption | null> {
    await this.connections.clearExpiredLimits();
    const models = await this.connections.models();
    let connections = await this.connections.list();
    for (;;) {
      const chosen = pickFallback({
        currentConnectionId: current.connectionId,
        currentModelId: current.modelId,
        preferred,
        connections,
        models,
      });
      if (!chosen) return null;
      if (!(await this.blockedBy(conversationId, { connectionId: chosen.connectionId, modelId: chosen.modelId })))
        return chosen;
      connections = connections.filter((connection) => connection.id !== chosen.connectionId);
    }
  }
}

function effortFor(option: ModelOption, options: TurnOptions): Effort | null {
  return chooseEffort(option, { requested: options.effort, kind: options.thinking?.kind ?? null });
}

function unusableConnectionCode(code: ProviderErrorCode): "invalid_key" | "cli_signed_out" | "no_credit" | null {
  if (code === "auth") return "invalid_key";
  if (code === "cli_signed_out") return "cli_signed_out";
  if (code === "no_credit") return "no_credit";
  return null;
}

export function failureCause(error: unknown): string {
  if (error instanceof ProviderError || error instanceof TurnBlockedError) return error.message.slice(0, 200);
  if (!(error instanceof Error)) return typeof error;
  const { code } = error as NodeJS.ErrnoException;
  return typeof code === "string" ? `${error.name} ${code}` : error.name;
}

function chatErrorCode(error: unknown): string {
  if (error instanceof TurnBlockedError) return error.code;
  if (!(error instanceof ProviderError)) return "unknown";
  switch (error.code) {
    case "auth":
    case "cli_signed_out":
      return "auth";
    case "limit_reached":
      return "limit_reached";
    case "no_credit":
      return "no_credit";
    case "rate_limited":
      return "rate_limited";
    case "too_large":
      return "too_large";
    case "company_removed":
      return "company_removed";
    case "unreachable":
    case "cli_missing":
      return "unreachable";
    case "bad_request":
      return error.message.includes("no_connection") ? "no_connection" : "unknown";
    default:
      return "unknown";
  }
}

class PartsBuilder {
  readonly parts: MessagePart[] = [];
  private readonly conversationId: string;
  private readonly messageId: string;
  private readonly hub: StreamHub;

  constructor(conversationId: string, messageId: string, hub: StreamHub) {
    this.conversationId = conversationId;
    this.messageId = messageId;
    this.hub = hub;
  }

  private readonly drafts = new Map<string, number>();

  appendText(text: string): void {
    this.append("text", text);
  }

  placeDraft(key: string, part: MessagePart): void {
    const index = this.drafts.get(key);
    if (index === undefined) {
      this.addPart(part);
      this.drafts.set(key, this.parts.length - 1);
      return;
    }
    this.replaceAt(index, part);
  }

  settleDraft(key: string, part: MessagePart | null): void {
    const index = this.drafts.get(key);
    if (index === undefined) {
      if (part) this.addPart(part);
      return;
    }
    this.drafts.delete(key);
    const current = this.parts[index];
    const next = part ?? (current ? droppedDraft(current) : null);
    if (next) this.replaceAt(index, next);
  }

  private replaceAt(index: number, part: MessagePart): void {
    this.parts[index] = part;
    this.hub.publish(this.conversationId, { type: "part", messageId: this.messageId, index, part });
  }

  appendReasoning(text: string): void {
    this.append("reasoning", text);
  }

  hasTool(id: string): boolean {
    return this.parts.some((part) => part.type === "tool" && part.id === id);
  }

  upsertTool(event: {
    id: string;
    name: string;
    title: string | null;
    label?: string | null;
    input: unknown;
    status: "running" | "done" | "error" | "waiting_approval" | "denied";
    output: string | null;
    app?: McpAppRef | null;
  }): void {
    const index = this.parts.findIndex((part) => part.type === "tool" && part.id === event.id);
    if (index >= 0) {
      const existing = this.parts[index];
      if (existing?.type !== "tool") return;
      const updated: MessagePart = {
        ...existing,
        name: event.name || existing.name,
        title: event.title ?? existing.title,
        label: event.label ?? existing.label ?? null,
        input: event.input ?? existing.input,
        status: event.status,
        output: event.output ?? existing.output,
        ...(event.app || existing.app ? { app: event.app ?? existing.app } : {}),
      };
      this.parts[index] = updated;
      this.hub.publish(this.conversationId, { type: "part", messageId: this.messageId, index, part: updated });
      return;
    }
    this.addPart({
      type: "tool",
      id: event.id,
      name: event.name,
      title: event.title,
      ...(event.label ? { label: event.label } : {}),
      input: event.input,
      status: event.status,
      output: event.output,
    });
  }

  addCompaction(round: number): number {
    this.addPart({ type: "compaction", status: "running", summary: null, round });
    return this.parts.length - 1;
  }

  setCompaction(index: number, update: Pick<CompactionPart, "status" | "summary">): void {
    const existing = this.parts[index];
    if (existing?.type !== "compaction") return;
    const updated: MessagePart = { ...existing, ...update };
    this.parts[index] = updated;
    this.hub.publish(this.conversationId, { type: "part", messageId: this.messageId, index, part: updated });
  }

  settleOpenTools(): void {
    this.parts.forEach((part, index) => {
      if (part.type === "compaction" && part.status === "running")
        this.setCompaction(index, { status: "failed", summary: null });
    });
    for (const part of this.parts) {
      if (part.type !== "tool" || (part.status !== "running" && part.status !== "waiting_approval")) continue;
      this.upsertTool({ ...part, status: "error" });
    }
  }

  addSource(url: string, title: string): void {
    if (this.parts.some((part) => part.type === "source" && part.url === url)) return;
    this.addPart({ type: "source", url, title });
  }

  addNotice(part: Extract<MessagePart, { type: "notice" }>): void {
    this.addPart(part);
  }

  addPart(part: MessagePart): void {
    if (part.type === "skill" && this.parts.some((seen) => seen.type === "skill" && seen.skillId === part.skillId)) {
      return;
    }
    this.parts.push(part);
    this.hub.publish(this.conversationId, {
      type: "part",
      messageId: this.messageId,
      index: this.parts.length - 1,
      part,
    });
  }

  private append(type: "text" | "reasoning", text: string): void {
    const last = this.parts[this.parts.length - 1];
    if (last && last.type === type) {
      last.text += text;
      this.hub.publish(this.conversationId, {
        type: "delta",
        messageId: this.messageId,
        index: this.parts.length - 1,
        text,
      });
      return;
    }
    this.addPart({ type, text });
  }
}

function promptFor(
  adapter: { placesTurnContext?: boolean },
  options: Pick<TurnOptions, "system" | "context">,
): { system: string; context: string | null } {
  const context = options.context?.trim() ? options.context : null;
  if (!context) return { system: options.system, context: null };
  if (adapter.placesTurnContext) return { system: options.system, context };
  return { system: `${options.system}\n\n${context}`, context: null };
}
