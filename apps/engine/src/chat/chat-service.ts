import {
  agentBubbles,
  autoSelection,
  isAuto,
  maxQuoteChars,
  unansweredPersonMessages,
  withoutHiddenSecrets,
  type AutoDecision,
  type Effort,
  type LiveViewState,
  type LiveViewStatePart,
  type MessagePart,
  type MessageQuote,
  type QuotePart,
  type TaskKind,
  type ModelSelection,
  type SendMessageBody,
} from "@polen/shared";
import type { ConnectionService } from "../connections/service.ts";
import { AutoRouter, type AutoHooks, type AutoTurn } from "./auto-router.ts";
import type { FileService } from "../files/service.ts";
import { newId } from "../ids.ts";
import { publicMessage, type ChatRepository, type StoredMessage } from "./repository.ts";
import type { StreamHub } from "./stream-hub.ts";
import { chatSystemPrompt } from "./system-prompt.ts";
import type { HistoryShaper, ToolHandler, TurnRunner } from "./turn-runner.ts";

export class ChatError extends Error {
  readonly code: string;
  readonly status: 400 | 403 | 404 | 409;
  constructor(code: string, status: 400 | 403 | 404 | 409) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export type TurnRequest = { webSearch: boolean; research: boolean };

export type ToolObserver = (call: { name: string; input: unknown; isError: boolean }) => MessagePart[];

export type PromptContributor = (
  conversationId: string,
  request: TurnRequest,
) => Promise<{
  instructions: string[];
  context?: string[];
  tools: ToolHandler[];
  fallbacks?: ModelSelection[];
  observe?: ToolObserver;
  revise?: ToolOutputReviser;
  withhold?: (toolName: string) => boolean;
  onlyReadOnly?: boolean;
  shapeHistory?: HistoryShaper;
  freshSession?: boolean;
  around?: (tool: ToolHandler) => ToolHandler;
}>;

export type ToolOutputReviser = (call: {
  conversationId: string;
  name: string;
  output: string;
  isError: boolean;
}) => string | null;

export function observedTool(
  tool: ToolHandler,
  observers: ToolObserver[],
  revisers: ToolOutputReviser[] = [],
): ToolHandler {
  if (observers.length === 0 && revisers.length === 0) return tool;
  return {
    ...tool,
    run: async (input, context) => {
      const ran = await tool.run(input, context);
      const revised = revisers.reduce<string | null>(
        (current, revise) =>
          current ??
          revise({
            conversationId: context.conversationId,
            name: tool.definition.name,
            output: ran.output,
            isError: ran.isError,
          }),
        null,
      );
      const result = revised === null ? ran : { ...ran, output: revised };
      const noted = observers.flatMap((observe) =>
        observe({ name: tool.definition.name, input, isError: result.isError }),
      );
      return noted.length > 0 ? { ...result, parts: [...(result.parts ?? []), ...noted] } : result;
    },
  };
}

export type TurnGuard = (conversationId: string, model: ModelSelection) => Promise<string | null>;

export type MessageFilter = (conversationId: string, text: string) => string;

export type TurnHolder = (conversationId: string, text: string) => Promise<number | null>;

export type QueueKeeper = (conversationId: string) => Promise<boolean>;

type AnswerStart = {
  model: ModelSelection;
  auto: AutoDecision | null;
  compareWith: ModelSelection | undefined;
  effort: Effort | null;
  kind: TaskKind | null;
  tools: TurnRequest;
};

type HeldTurn = {
  timer: ReturnType<typeof setTimeout>;
  until: number;
  firstAt: number;
  start: AnswerStart;
};

export const longestTurnHoldMs = 60_000;

const heldRetryMs = 1000;

export type TitleWriter = (input: {
  conversationId: string;
  question: string;
  answer: string;
}) => Promise<string | null>;

export class ChatService {
  private readonly repository: ChatRepository;
  private readonly connections: ConnectionService;
  private readonly files: FileService;
  private readonly hub: StreamHub;
  private closingTurns = 0;
  private readonly runner: TurnRunner;
  private readonly contributors: PromptContributor[] = [];
  private readonly turnGuards: TurnGuard[] = [];
  private readonly messageFilters: MessageFilter[] = [];
  private readonly turnHolders: TurnHolder[] = [];
  private readonly queueKeepers: QueueKeeper[] = [];
  private readonly held = new Map<string, HeldTurn>();
  private readonly starting = new Set<string>();
  private readonly autoSwitch: () => Promise<boolean>;
  private readonly rememberModel: ((selection: ModelSelection) => Promise<void>) | null;
  private titleWriter: TitleWriter | null = null;
  private readonly router: AutoRouter;

  constructor(options: {
    repository: ChatRepository;
    connections: ConnectionService;
    files: FileService;
    hub: StreamHub;
    runner: TurnRunner;
    autoSwitch: () => Promise<boolean>;
    rememberModel?: (selection: ModelSelection) => Promise<void>;
  }) {
    this.autoSwitch = options.autoSwitch;
    this.rememberModel = options.rememberModel ?? null;
    this.repository = options.repository;
    this.connections = options.connections;
    this.files = options.files;
    this.hub = options.hub;
    this.runner = options.runner;
    this.router = new AutoRouter({ connections: options.connections, repository: options.repository });
  }

  useAutoHooks(hooks: Partial<AutoHooks>): void {
    this.router.use(hooks);
  }

  addContributor(contributor: PromptContributor): void {
    this.contributors.push(contributor);
  }

  addMessageFilter(filter: MessageFilter): void {
    this.messageFilters.push(filter);
  }

  private filtered(conversationId: string, text: string): string {
    return this.messageFilters.reduce((current, filter) => filter(conversationId, current), text);
  }

  addTurnHolder(holder: TurnHolder): void {
    this.turnHolders.push(holder);
  }

  addQueueKeeper(keeper: QueueKeeper): void {
    this.queueKeepers.push(keeper);
  }

  private async queuesWhileBusy(conversationId: string): Promise<boolean> {
    for (const keeper of this.queueKeepers) if (await keeper(conversationId)) return true;
    return false;
  }

  async unqueue(conversationId: string, messageId: string): Promise<void> {
    const entry = this.held.get(conversationId);
    if (!entry) throw new ChatError("not_queued", 409);
    const queued = unansweredPersonMessages(await this.repository.listMessages(conversationId));
    if (!queued.some((message) => message.id === messageId)) throw new ChatError("not_queued", 409);
    this.dropHeld(conversationId);
    try {
      await this.repository.deleteMessage(messageId);
    } catch (error) {
      this.holdTurn(conversationId, heldRetryMs, entry.start);
      throw error;
    }
    this.hub.publish(conversationId, { type: "message_removed", messageId });
    if (queued.length > 1) this.holdTurn(conversationId, heldRetryMs, entry.start);
  }

  hasPendingTurns(): boolean {
    return this.starting.size > 0 || this.held.size > 0 || this.closingTurns > 0;
  }

  isHolding(conversationId: string): boolean {
    return this.held.has(conversationId);
  }

  isStarting(conversationId: string): boolean {
    return this.starting.has(conversationId);
  }

  keepHolding(conversationId: string, ms: number): boolean {
    const entry = this.held.get(conversationId);
    if (!entry) return false;
    this.holdTurn(conversationId, ms, entry.start);
    return true;
  }

  private async holdFor(conversationId: string, text: string): Promise<number | null> {
    for (const holder of this.turnHolders) {
      const ms = await holder(conversationId, text);
      if (ms !== null) return ms;
    }
    return null;
  }

  private holdTurn(conversationId: string, ms: number, start: HeldTurn["start"]): void {
    const now = Date.now();
    const previous = this.held.get(conversationId);
    const firstAt = previous?.firstAt ?? now;
    const capped = Math.min(Math.max(now + ms, previous?.until ?? 0), firstAt + longestTurnHoldMs);
    const until = Math.max(capped, now + Math.min(ms, heldRetryMs));
    if (previous) clearTimeout(previous.timer);
    const timer = setTimeout(() => void this.releaseHeld(conversationId).catch(() => undefined), until - now);
    this.held.set(conversationId, { timer, until, start, firstAt });
  }

  private dropHeld(conversationId: string): void {
    const entry = this.held.get(conversationId);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.held.delete(conversationId);
  }

  private isBusy(conversationId: string): boolean {
    return this.runner.isRunning(conversationId) || this.starting.has(conversationId);
  }

  private async startOnce<T>(conversationId: string, start: () => Promise<T>): Promise<T> {
    this.starting.add(conversationId);
    try {
      return await start();
    } finally {
      this.starting.delete(conversationId);
    }
  }

  private async releaseHeld(conversationId: string): Promise<void> {
    const entry = this.held.get(conversationId);
    if (!entry) return;
    this.held.delete(conversationId);
    if (this.isBusy(conversationId)) {
      this.holdTurn(conversationId, heldRetryMs, entry.start);
      return;
    }
    await this.startOnce(conversationId, async () => {
      const seq = await this.repository.nextSeq(conversationId);
      await this.startAnswers(conversationId, { ...entry.start, seq });
    });
  }

  addTurnGuard(guard: TurnGuard): void {
    this.turnGuards.push(guard);
  }

  private async assertTurnAllowed(conversationId: string, model: ModelSelection): Promise<void> {
    for (const guard of this.turnGuards) {
      const refusal = await guard(conversationId, model);
      if (refusal) throw new ChatError(refusal, 403);
    }
  }

  setTitleWriter(writer: TitleWriter): void {
    this.titleWriter = writer;
  }

  async send(
    conversationId: string,
    body: SendMessageBody,
  ): Promise<{ user: StoredMessage; assistants: StoredMessage[] }> {
    const conversation = await this.repository.getConversation(conversationId);
    if (!conversation) throw new ChatError("not_found", 404);
    if (this.isBusy(conversationId) && !(await this.queuesWhileBusy(conversationId))) throw new ChatError("busy", 409);
    if (!body.text.trim() && body.attachmentIds.length === 0) throw new ChatError("empty", 400);
    const text = this.filtered(conversationId, body.text);
    const parts: MessagePart[] = [];
    for (const fileId of body.attachmentIds) {
      const file = await this.files.get(fileId);
      if (file) parts.push({ type: "attachment", fileId: file.id, name: file.name, mime: file.mime, size: file.size });
    }
    const turn: AutoTurn = {
      conversationId,
      incognito: conversation.incognito,
      text,
      attachments: parts.flatMap((part) => (part.type === "attachment" ? [{ name: part.name, mime: part.mime }] : [])),
      selectionArtifactId: body.selection?.artifactId ?? null,
      webSearch: body.tools.webSearch || body.tools.research,
      dictated: body.origin === "dictated",
    };
    const { requested, model, auto } = await this.pickModel(body.model ?? conversation.model, turn);
    await this.assertTurnAllowed(conversationId, model);
    if (this.rememberModel && conversation.kind === "chat" && !conversation.incognito) {
      await this.rememberModel(requested);
    }

    if (body.selection) parts.push({ type: "artifact_selection", ...body.selection });
    const view = body.view ? await this.viewState(conversationId, body.view) : null;
    if (view) parts.push(view);
    const quote = body.quote ? await this.quoted(conversationId, body.quote) : null;
    if (quote) parts.push(quote);
    if (text.trim()) parts.push({ type: "text", text });

    const effort = body.effort !== undefined ? body.effort : conversation.effort;
    await this.repository.updateConversation(conversationId, {
      model: requested,
      effort: effort ?? null,
      ...(conversation.archivedAt ? { archived: false } : {}),
    });

    const seq = await this.repository.nextSeq(conversationId);
    const user = await this.repository.insertMessage({
      conversationId,
      seq,
      role: "user",
      parts,
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    this.hub.publish(conversationId, { type: "message", message: publicMessage(user) });

    const start = {
      model,
      auto,
      compareWith: body.compareWith,
      effort: effort ?? null,
      kind: auto?.kind ?? (effort ? null : await this.router.ruleKind(turn)),
      tools: body.tools,
    };
    const hold = await this.holdFor(conversationId, text);
    if (hold !== null) {
      this.holdTurn(conversationId, hold, start);
      return { user, assistants: [] };
    }
    if (this.isBusy(conversationId)) {
      this.holdTurn(conversationId, heldRetryMs, start);
      return { user, assistants: [] };
    }
    this.dropHeld(conversationId);
    const assistants = await this.startOnce(conversationId, () =>
      this.startAnswers(conversationId, { ...start, seq: seq + 1 }),
    );
    return { user, assistants };
  }

  private async viewState(conversationId: string, view: LiveViewState): Promise<LiveViewStatePart | null> {
    const message = await this.repository.getMessage(view.messageId);
    const part =
      message && message.conversationId === conversationId && message.role === "assistant"
        ? message.parts.find((candidate) => candidate.type === "live_view" && candidate.id === view.viewId)
        : undefined;
    if (part?.type !== "live_view" || part.status !== "ready") return null;
    return { type: "live_view_state", ...view, title: part.title };
  }

  private async quoted(conversationId: string, quote: MessageQuote): Promise<QuotePart | null> {
    const message = await this.repository.getMessage(quote.messageId);
    if (!message || message.conversationId !== conversationId) return null;
    const bubble = agentBubbles(message).find((candidate) => candidate.id === quote.bubbleId);
    if (!bubble?.text.trim()) return null;
    return { type: "quote", ...quote, text: bubble.text.slice(0, maxQuoteChars) };
  }

  async edit(conversationId: string, messageId: string, edited: string): Promise<void> {
    const text = this.filtered(conversationId, edited);
    const conversation = await this.repository.getConversation(conversationId);
    if (!conversation) throw new ChatError("not_found", 404);
    if (this.runner.isRunning(conversationId)) throw new ChatError("busy", 409);
    const message = await this.repository.getMessage(messageId);
    if (!message || message.conversationId !== conversationId || message.role !== "user")
      throw new ChatError("not_found", 404);
    if (!(await this.repository.isVisible(messageId))) throw new ChatError("not_found", 404);
    const attachmentIds = message.parts.flatMap((part) => (part.type === "attachment" ? [part.fileId] : []));
    if (!text.trim() && attachmentIds.length === 0) throw new ChatError("empty", 400);
    const selection = message.parts.find((part) => part.type === "artifact_selection");
    const view = message.parts.find((part) => part.type === "live_view_state");
    const quote = message.parts.find((part) => part.type === "quote");
    await this.pickModel(conversation.model, this.turnOf(conversation, message.parts, text));
    await this.repository.branchAt(conversationId, message.seq, "user");
    await this.send(conversationId, {
      text,
      attachmentIds,
      ...(selection?.type === "artifact_selection"
        ? {
            selection: {
              artifactId: selection.artifactId,
              version: selection.version,
              targets: selection.targets,
              label: selection.label,
              title: selection.title,
            },
          }
        : {}),
      ...(view?.type === "live_view_state"
        ? {
            view: {
              messageId: view.messageId,
              viewId: view.viewId,
              label: view.label,
              ...(view.state ? { state: view.state } : {}),
            },
          }
        : {}),
      ...(quote?.type === "quote" ? { quote: { messageId: quote.messageId, bubbleId: quote.bubbleId } } : {}),
      tools: { webSearch: false, research: false },
    });
  }

  async retry(conversationId: string, messageId: string, model?: ModelSelection): Promise<void> {
    const conversation = await this.repository.getConversation(conversationId);
    if (!conversation) throw new ChatError("not_found", 404);
    if (this.runner.isRunning(conversationId)) throw new ChatError("busy", 409);
    const message = await this.repository.getMessage(messageId);
    if (!message || message.conversationId !== conversationId || message.role !== "assistant")
      throw new ChatError("not_found", 404);
    if (!(await this.repository.isVisible(messageId))) throw new ChatError("not_found", 404);
    const history = await this.repository.listMessages(conversationId);
    const user = [...history].reverse().find((candidate) => candidate.role === "user" && candidate.seq < message.seq);
    if (!user) throw new ChatError("not_found", 404);
    const text = user.parts.find((part) => part.type === "text");
    const requested = model ?? (message.auto ? autoSelection : message.model) ?? conversation.model;
    const picked = await this.pickModel(
      requested,
      this.turnOf(conversation, user.parts, text?.type === "text" ? text.text : ""),
    );
    await this.assertTurnAllowed(conversationId, picked.model);
    if (model && !isAuto(conversation.model)) await this.repository.updateConversation(conversationId, { model });
    await this.repository.branchAt(conversationId, message.seq, "assistant");
    await this.startAnswers(conversationId, {
      seq: message.seq,
      model: picked.model,
      auto: picked.auto,
      compareWith: undefined,
      effort: conversation.effort,
      kind:
        picked.auto?.kind ??
        (conversation.effort
          ? null
          : await this.router.ruleKind(this.turnOf(conversation, user.parts, text?.type === "text" ? text.text : ""))),
      tools: { webSearch: false, research: false },
    });
  }

  async switchVersion(conversationId: string, groupId: string, index: number): Promise<void> {
    if (!(await this.repository.getConversation(conversationId))) throw new ChatError("not_found", 404);
    if (this.runner.isRunning(conversationId)) throw new ChatError("busy", 409);
    if (!(await this.repository.switchVersion(conversationId, groupId, index))) throw new ChatError("not_found", 404);
  }

  private turnOf(conversation: { id: string; incognito: boolean }, parts: MessagePart[], text: string): AutoTurn {
    const selection = parts.find((part) => part.type === "artifact_selection");
    return {
      conversationId: conversation.id,
      incognito: conversation.incognito,
      text,
      attachments: parts.flatMap((part) => (part.type === "attachment" ? [{ name: part.name, mime: part.mime }] : [])),
      selectionArtifactId: selection?.type === "artifact_selection" ? selection.artifactId : null,
      webSearch: false,
      dictated: false,
    };
  }

  private async pickModel(
    requested: ModelSelection | null | undefined,
    turn: AutoTurn,
  ): Promise<{ requested: ModelSelection; model: ModelSelection; auto: AutoDecision | null }> {
    if (!requested) throw new ChatError("no_connection", 400);
    if (!isAuto(requested)) {
      if (!(await this.connections.findModel(requested.connectionId, requested.modelId)))
        throw new ChatError("no_connection", 400);
      return { requested, model: requested, auto: null };
    }
    const outcome = await this.router.decide(turn);
    if (!outcome.ok) throw new ChatError(outcome.code, outcome.code === "spend_limit" ? 403 : 400);
    if (!(await this.connections.findModel(outcome.model.connectionId, outcome.model.modelId)))
      throw new ChatError("no_connection", 400);
    return { requested, model: outcome.model, auto: outcome.decision };
  }

  private async startAnswers(conversationId: string, input: AnswerStart & { seq: number }): Promise<StoredMessage[]> {
    const targets = [input.model];
    if (input.compareWith) {
      const other = await this.connections.findModel(input.compareWith.connectionId, input.compareWith.modelId);
      if (other) targets.push(input.compareWith);
    }
    const compareGroup = targets.length > 1 ? newId("cmp") : null;
    const assistants: StoredMessage[] = [];
    for (const [index, target] of targets.entries()) {
      const targetOption = await this.connections.findModel(target.connectionId, target.modelId);
      const connection = await this.connections.get(target.connectionId);
      const assistant = await this.repository.insertMessage({
        conversationId,
        seq: input.seq,
        role: "assistant",
        parts: [],
        status: "streaming",
        model: target,
        modelLabel: targetOption?.label ?? null,
        connectionLabel: connection?.label ?? null,
        compareGroup,
        auto: index === 0 ? input.auto : null,
      });
      assistants.push(assistant);
      this.hub.publish(conversationId, { type: "message", message: publicMessage(assistant) });
    }

    const request: TurnRequest = { webSearch: input.tools.webSearch, research: input.tools.research };
    const contributions = await Promise.all(
      this.contributors.map((contributor) => contributor(conversationId, request)),
    );
    const system = chatSystemPrompt({
      today: new Date().toISOString().slice(0, 10),
      projectInstructions: null,
      memories: [],
      extra: contributions.flatMap((contribution) => contribution.instructions),
    });
    const context = contributions.flatMap((contribution) => contribution.context ?? []).join("\n\n");
    const observers = contributions.flatMap((contribution) => (contribution.observe ? [contribution.observe] : []));
    const revisers = contributions.flatMap((contribution) => (contribution.revise ? [contribution.revise] : []));
    const withholders = contributions.flatMap((contribution) => (contribution.withhold ? [contribution.withhold] : []));
    const onlyReadOnly = contributions.some((contribution) => contribution.onlyReadOnly === true);
    const offeredTools = contributions.flatMap((contribution) => contribution.tools);
    const readOnlyNames = new Set(
      offeredTools.filter((tool) => tool.readOnly === true).map((tool) => tool.definition.name),
    );
    const writableNames = new Set(
      offeredTools.filter((tool) => tool.readOnly !== true).map((tool) => tool.definition.name),
    );
    const withhold = (toolName: string) =>
      withholders.some((withholds) => withholds(toolName)) ||
      (onlyReadOnly && (!readOnlyNames.has(toolName) || writableNames.has(toolName)));
    const arounds = contributions.flatMap((contribution) => (contribution.around ? [contribution.around] : []));
    const tools = offeredTools
      .filter((tool) => !withhold(tool.definition.name))
      .map((tool) =>
        observedTool(
          arounds.reduce((inner, around) => around(inner), tool),
          observers,
          revisers,
        ),
      );
    const preferredFallbacks = contributions.flatMap((contribution) => contribution.fallbacks ?? []);
    const allowFallback = compareGroup === null && (await this.autoSwitch());
    const shapers = contributions.flatMap((contribution) =>
      contribution.shapeHistory ? [contribution.shapeHistory] : [],
    );
    const shapeHistory: HistoryShaper = (history) => shapers.reduce((current, shape) => shape(current), history);
    const freshSession = contributions.some((contribution) => contribution.freshSession === true);

    for (const [index, assistant] of assistants.entries()) {
      const target = targets[index];
      if (!target) continue;
      void this.runner
        .run({
          conversationId,
          assistant,
          model: target,
          effort: input.effort,
          thinking: { kind: input.kind },
          webSearch: input.tools.webSearch || input.tools.research,
          system,
          context,
          tools,
          allowFallback,
          autoChosen: compareGroup === null && input.auto !== null,
          preferredFallbacks,
          withhold,
          shapeHistory,
          freshSession,
        })
        .then(() => this.closeTurn(conversationId));
    }
    return assistants;
  }

  private async closeTurn(conversationId: string): Promise<void> {
    this.closingTurns += 1;
    try {
      await this.afterTurn(conversationId);
    } finally {
      this.closingTurns -= 1;
    }
  }

  private async afterTurn(conversationId: string): Promise<void> {
    const conversation = await this.repository.getConversation(conversationId);
    if (!conversation || conversation.title) return;
    const history = await this.repository.listMessages(conversationId);
    const firstUser = history.find((message) => message.role === "user");
    const text = firstUser?.parts.find((part) => part.type === "text");
    const title =
      text?.type === "text"
        ? headline(text.text)
        : (firstUser?.parts.find((part) => part.type === "attachment") as { name?: string } | undefined)?.name;
    if (!title) return;
    await this.repository.updateConversation(conversationId, { title });
    this.hub.publish(conversationId, { type: "title", conversationId, title });
    if (!this.titleWriter || text?.type !== "text") return;
    const reply = history.find((message) => message.role === "assistant" && message.status === "done");
    const answer = reply?.parts.find((part) => part.type === "text");
    const written = await this.titleWriter({
      conversationId,
      question: text.text,
      answer: answer?.type === "text" ? answer.text : "",
    }).catch(() => null);
    const better = written ? headline(written.replace(/^["'“”]+|["'“”.]+$/g, "")) : "";
    if (!better || better === title) return;
    const current = await this.repository.getConversation(conversationId);
    if (current?.title !== title) return;
    await this.repository.updateConversation(conversationId, { title: better });
    this.hub.publish(conversationId, { type: "title", conversationId, title: better });
  }
}

export function headline(text: string): string {
  const firstLine = withoutHiddenSecrets(text).trim().split(/\n/)[0] ?? "";
  const clean = firstLine
    .replace(/[#*_`>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= 60) return clean;
  const cut = clean.slice(0, 60);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 30 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}
