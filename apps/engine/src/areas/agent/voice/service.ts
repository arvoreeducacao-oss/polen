import {
  AgentVoiceError,
  AgentVoiceSettings,
  agentSentText,
  agentStandingParts,
  agentVoiceLink,
  agentVoiceModel,
  agentVoiceSetup,
  type AgentCardReaction,
  type AgentPushEvent,
  type AgentVoiceCard,
  type AgentVoiceNews,
  type AgentVoiceOutcome,
  type AgentVoiceSession,
  type AgentVoiceStatus,
  type Approval,
  type LiveTokenMinter,
  type MessagePart,
  type StartAgentVoiceBody,
} from "@polen/shared";
import { allowForGood, settledOnItsOwnScreen, type ApprovalService } from "../../../approvals/service.ts";
import type { ChatRepository, StoredMessage } from "../../../chat/repository.ts";
import type { EndedTurn } from "../../../chat/turn-runner.ts";
import type { ConnectionService } from "../../../connections/service.ts";
import { connectionKeyName, type KeyStore } from "../../../keystore/key-store.ts";
import type { SettingsService } from "../../../settings/service.ts";
import type { PersonalAgentService } from "../service.ts";
import { agentVoiceInstructions, type VoiceOpening } from "./instructions.ts";

export const agentVoiceKey = "agent_voice";
export const agentVoiceAnswerWaitMs = 90_000;
export const agentVoiceIdleWaitMs = 60_000;
export const agentVoiceCardSettleMs = 600;
const maxCardDetailChars = 400;

type NewsListener = (news: AgentVoiceNews) => void;
type Waiter = { conversationId: string; resolve: () => void };
type Snapshot = Map<string, number>;

function sentParts(message: Pick<StoredMessage, "role" | "parts">): MessagePart[] {
  return message.role === "assistant" ? message.parts.filter((part) => agentSentText(part) !== null) : [];
}

export function sentTexts(message: Pick<StoredMessage, "role" | "parts">, heard = 0): string[] {
  const standing = new Set(agentStandingParts(message.parts));
  return sentParts(message)
    .slice(heard)
    .filter((part) => standing.has(part))
    .map((part) => (agentSentText(part) ?? "").trim());
}

function cardOf(approval: Approval): AgentVoiceCard {
  return {
    id: approval.id,
    title: approval.title,
    detail: approval.detail.slice(0, maxCardDetailChars),
    ...(settledOnItsOwnScreen(approval.kind) ? { needsScreen: true } : {}),
    ...(allowForGood(approval) ? { offersAlways: true } : {}),
  };
}

export const maxToldItems = 500;

export function forgetOldest(told: Map<string, number> | Set<string>): void {
  for (const key of told.keys()) {
    if (told.size <= maxToldItems) return;
    told.delete(key);
  }
}

export type AgentVoiceSource =
  { kind: "own" } | { kind: "company"; mint: (instructions: string) => Promise<string> } | { kind: "closed" };

export class AgentVoice {
  private readonly connections: Pick<ConnectionService, "list">;
  private readonly keys: Pick<KeyStore, "get">;
  private readonly settings: Pick<SettingsService, "read" | "write">;
  private readonly repository: Pick<ChatRepository, "getMessage" | "listMessages">;
  private readonly approvals: Pick<ApprovalService, "listPending" | "isParked">;
  private readonly agent: Pick<PersonalAgentService, "config" | "owns" | "reactToCard" | "home">;
  private readonly isRunning: (conversationId: string) => boolean;
  private readonly send: (conversationId: string, text: string) => Promise<void>;
  private readonly name: () => Promise<string>;
  private readonly mint: LiveTokenMinter;
  private readonly source: () => Promise<AgentVoiceSource>;
  private readonly now: () => number;
  private readonly answerWaitMs: number;
  private readonly idleWaitMs: number;
  private readonly cardSettleMs: number;
  private readonly listeners = new Set<NewsListener>();
  private readonly waiters = new Set<Waiter>();
  private readonly toldTexts = new Map<string, number>();
  private readonly toldCards = new Set<string>();
  private enabled = false;

  constructor(options: {
    connections: Pick<ConnectionService, "list">;
    keys: Pick<KeyStore, "get">;
    settings: Pick<SettingsService, "read" | "write">;
    repository: Pick<ChatRepository, "getMessage" | "listMessages">;
    approvals: Pick<ApprovalService, "listPending" | "isParked">;
    agent: Pick<PersonalAgentService, "config" | "owns" | "reactToCard" | "home">;
    isRunning: (conversationId: string) => boolean;
    send: (conversationId: string, text: string) => Promise<void>;
    name: () => Promise<string>;
    mint: LiveTokenMinter;
    source?: () => Promise<AgentVoiceSource>;
    now?: () => number;
    answerWaitMs?: number;
    idleWaitMs?: number;
    cardSettleMs?: number;
  }) {
    this.connections = options.connections;
    this.keys = options.keys;
    this.settings = options.settings;
    this.repository = options.repository;
    this.approvals = options.approvals;
    this.agent = options.agent;
    this.isRunning = options.isRunning;
    this.send = options.send;
    this.name = options.name;
    this.mint = options.mint;
    this.source = options.source ?? (async () => ({ kind: "own" }));
    this.now = options.now ?? Date.now;
    this.answerWaitMs = options.answerWaitMs ?? agentVoiceAnswerWaitMs;
    this.idleWaitMs = options.idleWaitMs ?? agentVoiceIdleWaitMs;
    this.cardSettleMs = options.cardSettleMs ?? agentVoiceCardSettleMs;
  }

  async allowed(): Promise<boolean> {
    return (await this.currentSource()).kind !== "closed";
  }

  async status(): Promise<AgentVoiceStatus> {
    const source = await this.currentSource();
    return {
      allowed: source.kind !== "closed",
      available: source.kind === "company" || (source.kind === "own" && (await this.apiKey()) !== null),
      enabled: (await this.settings.read(agentVoiceKey, AgentVoiceSettings)).enabled,
      agentOn: (await this.agent.config()).status !== "off",
      model: agentVoiceModel,
    };
  }

  async load(): Promise<void> {
    this.enabled = (await this.settings.read(agentVoiceKey, AgentVoiceSettings)).enabled;
  }

  async setEnabled(enabled: boolean): Promise<AgentVoiceStatus> {
    await this.settings.write(agentVoiceKey, { enabled });
    this.enabled = enabled;
    return this.status();
  }

  async start(body: StartAgentVoiceBody): Promise<AgentVoiceSession> {
    const mint = await this.minterFor(await this.currentSource());
    if ((await this.agent.config()).status === "off") throw new AgentVoiceError("agent_off");
    const instructions = agentVoiceInstructions({
      locale: body.locale,
      today: new Date(this.now()).toISOString().slice(0, 10),
      name: await this.name(),
      opening: await this.opening(body.messageId),
    });
    return { token: await mint(instructions), model: agentVoiceModel };
  }

  private async minterFor(source: AgentVoiceSource): Promise<(instructions: string) => Promise<string>> {
    if (source.kind === "closed") throw new AgentVoiceError("not_allowed");
    if (source.kind === "company") return source.mint;
    const apiKey = await this.apiKey();
    if (!apiKey) throw new AgentVoiceError("no_connection");
    return (instructions) => this.mint({ apiKey, setup: agentVoiceSetup(instructions) });
  }

  private async currentSource(): Promise<AgentVoiceSource> {
    return this.source().catch((): AgentVoiceSource => ({ kind: "closed" }));
  }

  async ask(text: string): Promise<AgentVoiceOutcome> {
    const home = await this.agent.home();
    if (!home) throw new AgentVoiceError("agent_off");
    const waiting = await this.cardsIn(home);
    if (this.isRunning(home) && waiting.length > 0) {
      for (const card of waiting) this.toldCards.add(card.id);
      forgetOldest(this.toldCards);
      return { messages: [], cards: waiting, working: false };
    }
    await this.untilIdle(home);
    const snapshot = await this.snapshot(home);
    const cardsBefore = new Set((await this.cards()).map((card) => card.id));
    const settled = this.settled(home);
    const sent = await this.send(home, text).then(
      () => true,
      () => false,
    );
    if (!sent) throw new AgentVoiceError("busy");
    const finished = await settled;
    return this.outcome(home, snapshot, cardsBefore, !finished);
  }

  async decide(approvalId: string, reaction: AgentCardReaction, always = false): Promise<AgentVoiceOutcome> {
    const approval = (await this.approvals.listPending()).find((candidate) => candidate.id === approvalId);
    if (!approval || !(await this.agent.owns(approval.conversationId))) throw new AgentVoiceError("not_found");
    if (reaction === "ok" && settledOnItsOwnScreen(approval.kind)) throw new AgentVoiceError("needs_screen");
    const conversationId = approval.conversationId;
    const snapshot = await this.snapshot(conversationId);
    const cardsBefore = new Set((await this.cards()).map((card) => card.id));
    const settled = this.settled(conversationId);
    const nothingFollows = reaction !== "ok" && this.approvals.isParked(approvalId);
    await this.agent.reactToCard(approvalId, reaction, always);
    if (nothingFollows) return this.outcome(conversationId, snapshot, cardsBefore, false);
    const finished = await settled;
    return this.outcome(conversationId, snapshot, cardsBefore, !finished);
  }

  waiting(): Promise<AgentVoiceCard[]> {
    return this.cards();
  }

  listening(): boolean {
    return this.listeners.size > 0;
  }

  subscribe(listener: NewsListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async announce(event: AgentPushEvent): Promise<boolean> {
    if (this.listeners.size === 0) return false;
    const message = await this.repository.getMessage(event.messageId);
    const messages = message ? this.unheard(message) : [];
    const cards = (await this.cards()).filter((card) => !this.toldCards.has(card.id));
    if (messages.length > 0 || cards.length > 0) {
      this.tell({ kind: event.kind, messageId: event.messageId, titles: event.titles, messages, cards });
    }
    return true;
  }

  pushEvent(event: AgentPushEvent): AgentPushEvent {
    return this.enabled ? { ...event, path: agentVoiceLink(event.messageId) } : event;
  }

  turnEnded(turn: Pick<EndedTurn, "conversationId">): void {
    this.wake(turn.conversationId);
  }

  approvalChanged(approval: Approval): void {
    if (approval.status !== "pending") return;
    const asked = [...this.waiters].some((waiter) => waiter.conversationId === approval.conversationId);
    this.wake(approval.conversationId);
    if (!asked) void this.announceCard(approval).catch(() => undefined);
  }

  private async announceCard(approval: Approval): Promise<void> {
    if (this.listeners.size === 0 || this.toldCards.has(approval.id)) return;
    if (!(await this.agent.owns(approval.conversationId))) return;
    await new Promise((resolve) => setTimeout(resolve, this.cardSettleMs));
    if (this.toldCards.has(approval.id)) return;
    const message = approval.messageId
      ? await this.repository.getMessage(approval.messageId)
      : await this.latestAgentMessage(approval.conversationId);
    this.tell({
      kind: "needs_you",
      messageId: message?.id ?? "",
      titles: [approval.title],
      messages: message ? this.unheard(message) : [],
      cards: [cardOf(approval)],
    });
  }

  private async latestAgentMessage(conversationId: string): Promise<StoredMessage | null> {
    const history = await this.repository.listMessages(conversationId);
    return [...history].reverse().find((message) => message.role === "assistant") ?? null;
  }

  private tell(news: AgentVoiceNews): void {
    for (const card of news.cards) this.toldCards.add(card.id);
    forgetOldest(this.toldCards);
    for (const listener of this.listeners) listener(news);
  }

  private unheard(message: Pick<StoredMessage, "id" | "role" | "parts">): string[] {
    const unheard = sentTexts(message, this.toldTexts.get(message.id));
    this.toldTexts.set(message.id, sentParts(message).length);
    forgetOldest(this.toldTexts);
    return unheard;
  }

  private wake(conversationId: string): void {
    for (const waiter of this.waiters) {
      if (waiter.conversationId !== conversationId) continue;
      this.waiters.delete(waiter);
      waiter.resolve();
    }
  }

  private settled(conversationId: string, ms = this.answerWaitMs): Promise<boolean> {
    return new Promise((resolve) => {
      const waiter: Waiter = {
        conversationId,
        resolve: () => {
          clearTimeout(timer);
          resolve(true);
        },
      };
      const timer = setTimeout(() => {
        this.waiters.delete(waiter);
        resolve(false);
      }, ms);
      this.waiters.add(waiter);
    });
  }

  private async untilIdle(conversationId: string): Promise<void> {
    const deadline = this.now() + this.idleWaitMs;
    while (this.isRunning(conversationId) && this.now() < deadline) {
      await this.settled(conversationId, Math.max(0, deadline - this.now()));
    }
  }

  private async apiKey(): Promise<string | null> {
    for (const connection of await this.connections.list()) {
      if (connection.provider !== "google") continue;
      const key = this.keys.get(connectionKeyName(connection.id));
      if (key) return key;
    }
    return null;
  }

  private async cards(): Promise<AgentVoiceCard[]> {
    const cards: AgentVoiceCard[] = [];
    for (const approval of await this.approvals.listPending()) {
      if (await this.agent.owns(approval.conversationId)) cards.push(cardOf(approval));
    }
    return cards;
  }

  private async cardsIn(conversationId: string): Promise<AgentVoiceCard[]> {
    return (await this.approvals.listPending())
      .filter((approval) => approval.conversationId === conversationId)
      .map(cardOf);
  }

  private async opening(messageId: string | undefined): Promise<VoiceOpening> {
    const cards = await this.cards();
    for (const card of cards) this.toldCards.add(card.id);
    forgetOldest(this.toldCards);
    if (!messageId) return { messages: [], cards };
    const message = await this.repository.getMessage(messageId);
    if (!message || !(await this.agent.owns(message.conversationId))) return { messages: [], cards };
    const messages = sentTexts(message);
    this.toldTexts.set(message.id, sentParts(message).length);
    forgetOldest(this.toldTexts);
    return { messages, cards };
  }

  private async snapshot(conversationId: string): Promise<Snapshot> {
    const counts: Snapshot = new Map();
    for (const message of await this.repository.listMessages(conversationId)) {
      counts.set(message.id, sentParts(message).length);
    }
    return counts;
  }

  private async outcome(
    conversationId: string,
    snapshot: Snapshot,
    cardsBefore: ReadonlySet<string>,
    working: boolean,
  ): Promise<AgentVoiceOutcome> {
    const messages: string[] = [];
    for (const message of await this.repository.listMessages(conversationId)) {
      messages.push(...sentTexts(message, snapshot.get(message.id)));
      this.toldTexts.set(message.id, sentParts(message).length);
      forgetOldest(this.toldTexts);
    }
    const cards = (await this.cards()).filter((card) => !cardsBefore.has(card.id));
    for (const card of cards) this.toldCards.add(card.id);
    forgetOldest(this.toldCards);
    return { messages, cards, working: working && cards.length === 0 };
  }
}
