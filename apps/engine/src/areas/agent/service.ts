import { and, gte, inArray, isNotNull } from "drizzle-orm";
import { z } from "zod";
import {
  AgentPostPlace,
  AgentSchedule,
  PersonalAgentStatus,
  TaskSchedule,
  Usage,
  agentBubbles,
  agentMemoryPassTime,
  agentMemoryTrigger,
  agentMessageTriggerOf,
  agentToolNames,
  type AgentCardReaction,
  agentOpenTrigger,
  agentStartMessage,
  agentEventTrigger,
  agentRunOf,
  agentRunTimes,
  agentSubjectLink,
  autoSelection,
  agentTriggerOf,
  agentTriggers,
  agentUnsentTrigger,
  agentWakeMessage,
  agentWakeReason,
  defaultAgentCapMicros,
  AgentCallChoices,
  defaultAgentCallChoices,
  defaultAgentSchedule,
  isAgentOwnRun,
  maxAgentPostPlaces,
  maxAgentWakeDays,
  maxAgentWakes,
  nextRunAfter,
  samePlace,
  serviceStepText,
  agentThemeLink,
  maxAgentThemes,
  type AgentBubbleReaction,
  type AgentDone,
  type AgentMessageTrigger,
  type AgentNow,
  type AgentCallRequest,
  type AgentPushEvent,
  type AgentSubject,
  type AgentSubjectDetail,
  type AgentSuggestion,
  type AgentSuggestionDraft,
  type AgentTheme,
  type AgentThemeDraft,
  type AgentUpcoming,
  type AnswerThemeProposalBody,
  type Approval,
  type ApprovalPlace,
  type Conversation,
  type MessagePart,
  type PersonalAgentState,
  type ReactToBubbleBody,
  type Task,
  type UpdateAgentSubjectBody,
  type UpdateAgentThemeBody,
  type UpdatePersonalAgentBody,
} from "@polen/shared";
import { translate, type Locale } from "@polen/shared/i18n";
import { allowForGood, type ApprovalService } from "../../approvals/service.ts";
import type { ChatRepository, StoredMessage } from "../../chat/repository.ts";
import type { EndedTurn, TurnRunner } from "../../chat/turn-runner.ts";
import type { Database } from "../../db/client.ts";
import { messages } from "../../db/schema.ts";
import type { SettingsService } from "../../settings/service.ts";
import type { MemoryStore } from "../personalize/memory/store.ts";
import type { AgentTaskControl, AgentTaskSpec } from "../tasks/agent-tasks.ts";
import type { TaskPerson } from "../tasks/service.ts";
import { inAgentHours } from "./events/watcher.ts";
import { openedApps, ownMessageOutcomes, type OpenedApp, type OwnMessageOutcome } from "./history.ts";
import { AgentMemory, MemoryChangeError } from "./memory.ts";
import type { AgentStore, StoredSubject, SubjectPatch } from "./store.ts";

export const personalAgentKey = "personal_agent";

export const agentTurnHoldMs = 4000;

export const agentLaterOutput =
  "The person reacted to the card with the clock: not now, later. Nothing was done. Keep the draft and leave the subject in needs_you, with the same ready action in its status line, and bring it back in the next morning brief. Do not ask again in this turn. Answer with one short agent_message that says it comes back in tomorrow's brief, then end the turn.";

export const StoredAgent = z.object({
  status: PersonalAgentStatus.default("off"),
  schedule: AgentSchedule.default(defaultAgentSchedule),
  capMicros: z.number().int().positive().default(defaultAgentCapMicros),
  homeConversationId: z.string().nullable().default(null),
  wakeOnEvents: z.boolean().default(false),
  calls: AgentCallChoices.catch(defaultAgentCallChoices).default(defaultAgentCallChoices),
  postsAlone: z.array(AgentPostPlace).default([]),
});
export type StoredAgent = z.infer<typeof StoredAgent>;

export const notebookKey = "personal_agent_notebook";

export const AgentNotebook = z.object({
  text: z.string().default(""),
  updatedAt: z.string().nullable().default(null),
});
export type AgentNotebook = z.infer<typeof AgentNotebook>;

export type PlannedWake = { at: string; reason: string };

export const forgottenMessageChars = 200;

export class AgentError extends Error {
  readonly code: string;
  readonly status: 400 | 404 | 409;
  constructor(code: string, status: 400 | 404 | 409) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export type AgentSubjectInput = {
  subjectId?: string;
  title?: string;
  icon?: AgentSubject["icon"];
  state?: AgentSubject["state"];
  statusLine?: string;
  sources?: AgentSubject["sources"];
  people?: AgentSubject["people"];
  themeId?: string | null;
  note?: string;
};

export type NotePlacement = "added" | "rewritten" | "none";

export type AgentStatusInput = {
  title: string;
  step?: string;
  done?: number;
  total?: number;
  subjectId?: string;
};

type SubjectChange = { created: boolean; needsYou: boolean; changed: boolean };

export type AgentSender = (conversationId: string, text: string) => Promise<void>;
export type AgentNotifier = (event: AgentPushEvent) => Promise<void>;

function withCall(
  event: AgentPushEvent | null,
  call: AgentCallRequest | null,
  messageId: string,
): AgentPushEvent | null {
  if (!call) return event;
  return { ...(event ?? { kind: "needs_you", messageId, titles: [call.topic], path: "/agents" }), call };
}

function spoke(message: StoredMessage | null): boolean {
  return Boolean(
    message?.parts.some(
      (part) =>
        (part.type === "tool" && part.name === agentToolNames.message && part.status === "done") ||
        (part.type === "text" && part.text.trim().length > 0),
    ),
  );
}

function isChatReply(part: MessagePart): boolean {
  return (
    part.type === "tool" &&
    (part.name === agentToolNames.message || part.name === agentToolNames.react) &&
    part.status === "done"
  );
}

const dayMs = 24 * 60 * 60_000;
const doneWindowMs = dayMs;
const doneSubjectsWindowMs = 7 * 24 * 60 * 60_000;
const recentConversationsScanned = 200;
export const subjectsBeforeThemes = 5;
const dismissedSuggestionsShown = 30;
const maxReactionsTold = 20;
const recentConversationsListed = 25;
export const noteMergeWindowMs = 90 * 60_000;
const transcriptBudget = 24_000;

export type ConversationTurn = { role: "person" | "assistant"; at: string; text: string };

export type RecentConversation = {
  id: string;
  title: string;
  kind: string;
  link: string;
  updatedAt: string;
  messages: number;
  firstAsk: string;
  lastAsk: string;
  lastAnswer: string;
};

export type ConversationTranscript = {
  id: string;
  title: string;
  link: string;
  omittedEarlier: number;
  turns: ConversationTurn[];
};

function clip(text: string, max: number): string {
  const flat = text.trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function clipStart(text: string, max: number): string {
  const flat = text.trim();
  return flat.length > max ? `…${flat.slice(flat.length - max)}` : flat;
}

function messageText(message: StoredMessage): string {
  const pieces: string[] = [];
  for (const part of message.parts) {
    if (part.type === "text") pieces.push(part.text);
    if (part.type === "artifact") pieces.push(`[made ${part.kind}: ${part.title}]`);
    if (part.type === "attachment") pieces.push(`[attached ${part.name}]`);
  }
  return pieces.join("\n").trim();
}

function shownAnswers(stored: StoredMessage[]): Set<string> {
  const groups = new Map<string, StoredMessage[]>();
  for (const message of stored) {
    if (!message.compareGroup) continue;
    groups.set(message.compareGroup, [...(groups.get(message.compareGroup) ?? []), message]);
  }
  const shown = new Set<string>();
  for (const members of groups.values()) {
    const picked = members.find((member) => member.chosen === true) ?? members[0];
    if (picked) shown.add(picked.id);
  }
  return shown;
}

function conversationTurns(stored: StoredMessage[]): ConversationTurn[] {
  const shown = shownAnswers(stored);
  const turns: ConversationTurn[] = [];
  for (const message of stored) {
    if (message.compareGroup && !shown.has(message.id)) continue;
    const text = messageText(message);
    if (!text) continue;
    turns.push({ role: message.role === "user" ? "person" : "assistant", at: message.createdAt, text });
  }
  return turns;
}

function sameWords(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLowerCase();
}

function monthStart(now: number): string {
  const date = new Date(now);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)).toISOString();
}

function asksFromElsewhere(
  conversationId: string | null,
  before: StoredSubject | null,
  input: AgentSubjectInput,
): boolean {
  if (conversationId === null || input.state !== "needs_you" || input.note) return false;
  return before === null || before.conversationId !== conversationId;
}

export function noteTarget(
  last: { id: string; at: string } | null,
  answeredAt: string | null,
  now: string,
): string | null {
  if (!last || Date.parse(now) - Date.parse(last.at) >= noteMergeWindowMs) return null;
  if (answeredAt && answeredAt > last.at) return null;
  return last.id;
}

export class PersonalAgentService {
  private readonly db: Database;
  private readonly store: AgentStore;
  private readonly settings: SettingsService;
  private readonly repository: ChatRepository;
  private readonly runner: TurnRunner;
  private readonly approvals: ApprovalService;
  private readonly tasks: AgentTaskControl;
  private readonly person: () => Promise<TaskPerson>;
  private readonly now: () => number;
  private readonly live = new Map<string, AgentNow>();
  private readonly focus = new Map<string, string>();
  private readonly changes = new Map<string, Map<string, SubjectChange>>();
  private readonly send: AgentSender;
  private readonly notify: AgentNotifier | null;
  private readonly takeCall: (conversationId: string) => AgentCallRequest | null;
  readonly memory: AgentMemory | null;
  private known: Set<string> | null = null;
  private themeChanges: Promise<unknown> = Promise.resolve();
  private wakePlans: Promise<unknown> = Promise.resolve();
  private passIds: Set<string> | null = null;
  private readonly later = new Set<string>();
  private readonly unsent = new Map<string, string>();
  private readonly turnHoldMs: number;
  private readonly mailPerson: (threadId: string) => string | null;

  constructor(options: {
    db: Database;
    store: AgentStore;
    settings: SettingsService;
    repository: ChatRepository;
    runner: TurnRunner;
    approvals: ApprovalService;
    tasks: AgentTaskControl;
    person: () => Promise<TaskPerson>;
    now: () => number;
    send: AgentSender;
    notify?: AgentNotifier | null;
    takeCall?: (conversationId: string) => AgentCallRequest | null;
    turnHoldMs?: number;
    mailPerson?: (threadId: string) => string | null;
    memory?: MemoryStore | null;
    hiddenFromMemory?: (conversation: Conversation) => Promise<boolean>;
  }) {
    this.db = options.db;
    this.store = options.store;
    this.settings = options.settings;
    this.repository = options.repository;
    this.runner = options.runner;
    this.approvals = options.approvals;
    this.tasks = options.tasks;
    this.person = options.person;
    this.now = options.now;
    this.send = options.send;
    this.notify = options.notify ?? null;
    this.takeCall = options.takeCall ?? (() => null);
    this.turnHoldMs = options.turnHoldMs ?? agentTurnHoldMs;
    this.mailPerson = options.mailPerson ?? (() => null);
    const hiddenFromMemory = options.hiddenFromMemory ?? (async () => false);
    this.memory = options.memory
      ? new AgentMemory({
          memory: options.memory,
          store: options.store,
          repository: options.repository,
          now: options.now,
          locale: () => this.locale(),
          homeConversationId: async () => (await this.config()).homeConversationId,
          ownConversationIds: async () => {
            const ids = new Set(await this.conversationIds());
            for (const id of await this.memoryPasses()) ids.delete(id);
            return ids;
          },
          subjectTitle: async (conversationId) =>
            (await this.store.subjectOfConversation(conversationId))?.title ??
            (await this.store.themeOfConversation(conversationId))?.name ??
            null,
          hidden: hiddenFromMemory,
        })
      : null;
  }

  config(): Promise<StoredAgent> {
    return this.settings.read(personalAgentKey, StoredAgent);
  }

  async conversationIds(): Promise<Set<string>> {
    if (this.known) return this.known;
    const config = await this.config();
    const ids = new Set([
      ...(await this.store.conversationIds()),
      ...(await this.store.themeConversationIds()),
      ...(await this.memoryPasses()),
    ]);
    if (config.homeConversationId) ids.add(config.homeConversationId);
    this.known = ids;
    return ids;
  }

  private async memoryPasses(): Promise<Set<string>> {
    if (this.passIds) return this.passIds;
    this.passIds = new Set(await this.store.memoryPassConversationIds());
    return this.passIds;
  }

  async isMemoryPass(conversationId: string): Promise<boolean> {
    return (await this.memoryPasses()).has(conversationId);
  }

  async onRunStart(prompt: string, conversationId: string): Promise<void> {
    if (prompt !== agentMemoryTrigger || !this.memory) return;
    await this.memory.startPass(conversationId);
    (await this.memoryPasses()).add(conversationId);
    this.known?.add(conversationId);
  }

  async ensureMemorySchedule(): Promise<void> {
    const config = await this.config();
    if (config.status === "off" || !config.homeConversationId || !this.memory) return;
    const person = await this.person();
    await this.tasks.ensure({
      conversationId: config.homeConversationId,
      timeZone: person.timeZone,
      paused: config.status !== "on",
      run: this.memoryPassRun(person.locale),
    });
  }

  private memoryPassRun(locale: Locale): AgentTaskSpec {
    return {
      title: translate(locale, "personalAgent.task.memory"),
      prompt: agentMemoryTrigger,
      schedule: { kind: "daily", time: agentMemoryPassTime },
      delivery: "new_conversation",
    };
  }

  private async memoryPassRefusal(conversationId: string): Promise<string | null> {
    const memory = this.memory;
    if (!memory) return "memory_off";
    const config = await this.config();
    const refusal =
      config.status !== "on"
        ? "agent_paused"
        : (await this.overCap())
          ? "agent_cap_reached"
          : !(await memory.enabled())
            ? "memory_off"
            : this.runner.hasActiveTurns()
              ? "busy"
              : !(await memory.hasNews())
                ? "nothing_new"
                : null;
    if (refusal) await memory.finishPass(conversationId, refusal);
    return refusal;
  }

  async owns(conversationId: string): Promise<boolean> {
    return (await this.conversationIds()).has(conversationId);
  }

  async home(): Promise<string | null> {
    const config = await this.ensureHome(await this.config());
    return config.status === "off" ? null : config.homeConversationId;
  }

  async isHome(conversationId: string): Promise<boolean> {
    return (await this.config()).homeConversationId === conversationId;
  }

  subjectOfConversation(conversationId: string): Promise<StoredSubject | null> {
    return this.store.subjectOfConversation(conversationId);
  }

  openSubjects(): Promise<StoredSubject[]> {
    return this.store.subjects(this.iso(this.now() - doneWindowMs));
  }

  themes(): Promise<AgentTheme[]> {
    return this.store.themes();
  }

  themeOfConversation(conversationId: string): Promise<AgentTheme | null> {
    return this.store.themeOfConversation(conversationId);
  }

  async shouldProposeThemes(): Promise<boolean> {
    if ((await this.store.themes()).length > 0 || (await this.store.hasProposedThemes())) return false;
    const open = (await this.openSubjects()).filter((subject) => subject.state !== "done");
    return open.length >= subjectsBeforeThemes;
  }

  async proposeThemes(conversationId: string, drafts: AgentThemeDraft[]): Promise<void> {
    const asked = (await this.lastPersonMessageId(conversationId)) !== null;
    if (!asked && !(await this.shouldProposeThemes())) throw new AgentError("themes_already_proposed", 409);
    const room = maxAgentThemes - (await this.store.themes()).length;
    if (drafts.length > room) throw new AgentError("too_many_themes", 409);
    await this.store.proposeThemes(conversationId, await this.knownDrafts(drafts), this.iso(this.now()));
  }

  private async knownDrafts(drafts: AgentThemeDraft[]): Promise<AgentThemeDraft[]> {
    const existing = await this.store.knownSubjectIds(drafts.flatMap((draft) => draft.subjectIds));
    const taken = new Set<string>();
    const result: AgentThemeDraft[] = [];
    for (const draft of drafts) {
      const subjectIds: string[] = [];
      for (const id of draft.subjectIds) {
        if (taken.has(id) || !existing.has(id)) continue;
        taken.add(id);
        subjectIds.push(id);
      }
      result.push({ ...draft, subjectIds });
    }
    return result;
  }

  private oneThemeChangeAtATime<T>(change: () => Promise<T>): Promise<T> {
    const next = this.themeChanges.then(change, change);
    this.themeChanges = next.catch(() => undefined);
    return next;
  }

  async answerThemeProposal(id: string, body: AnswerThemeProposalBody): Promise<PersonalAgentState> {
    await this.oneThemeChangeAtATime(() => this.settleThemeProposal(id, body));
    return this.state();
  }

  private async settleThemeProposal(id: string, body: AnswerThemeProposalBody): Promise<void> {
    if (body.answer === "accept" && (await this.store.themes()).length + body.themes.length > maxAgentThemes)
      throw new AgentError("too_many_themes", 409);
    const status = body.answer === "accept" ? "accepted" : "declined";
    if (!(await this.store.answerThemeProposal(id, status, this.iso(this.now()))))
      throw new AgentError("already_decided", 409);
    if (body.answer !== "accept") return;
    const created: AgentTheme[] = [];
    try {
      for (const draft of body.themes) created.push(await this.addTheme(draft));
    } catch (error) {
      for (const theme of created) await this.store.setThemeRemoved(theme.id, this.iso(this.now()));
      await this.store.reopenThemeProposal(id);
      throw error;
    }
  }

  createTheme(draft: AgentThemeDraft): Promise<AgentTheme> {
    return this.oneThemeChangeAtATime(() => this.addTheme(draft));
  }

  private async addTheme(draft: AgentThemeDraft): Promise<AgentTheme> {
    if ((await this.store.themes()).length >= maxAgentThemes) throw new AgentError("too_many_themes", 409);
    const [known] = await this.knownDrafts([draft]);
    const conversation = await this.repository.createConversation({
      kind: "chat",
      projectId: null,
      model: { ...autoSelection },
      effort: null,
    });
    await this.repository.updateConversation(conversation.id, { title: draft.name });
    const theme = await this.store.createTheme({
      conversationId: conversation.id,
      name: draft.name,
      emoji: draft.emoji,
      instructions: draft.instructions,
      now: this.iso(this.now()),
    });
    this.known?.add(conversation.id);
    await this.store.fileSubjects(known?.subjectIds ?? [], theme.id);
    return theme;
  }

  async updateTheme(id: string, body: UpdateAgentThemeBody): Promise<AgentTheme> {
    const theme = await this.store.updateTheme(
      id,
      {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.emoji !== undefined ? { emoji: body.emoji } : {}),
        ...(body.instructions !== undefined ? { instructions: body.instructions } : {}),
      },
      this.iso(this.now()),
    );
    if (!theme) throw new AgentError("not_found", 404);
    if (body.name) await this.repository.updateConversation(theme.conversationId, { title: body.name });
    return theme;
  }

  async changeThemeForPerson(conversationId: string, id: string, body: UpdateAgentThemeBody): Promise<AgentTheme> {
    const before = await this.store.theme(id);
    if (!before) throw new AgentError("theme_not_found", 404);
    const theme = await this.updateTheme(id, body);
    const done = await this.store.addDone({
      subjectId: null,
      conversationId,
      kind: "theme",
      text: theme.name,
      now: this.iso(this.now()),
    });
    await this.store.addThemeChange(done.id, before);
    return theme;
  }

  async removeTheme(id: string): Promise<void> {
    const theme = await this.store.theme(id);
    if (!theme) throw new AgentError("not_found", 404);
    this.runner.stop(theme.conversationId);
    await this.store.setThemeRemoved(id, this.iso(this.now()));
  }

  restoreTheme(id: string): Promise<AgentTheme> {
    return this.oneThemeChangeAtATime(() => this.bringThemeBack(id));
  }

  private async bringThemeBack(id: string): Promise<AgentTheme> {
    if ((await this.store.themes()).length >= maxAgentThemes) throw new AgentError("too_many_themes", 409);
    await this.store.setThemeRemoved(id, null);
    const theme = await this.store.theme(id);
    if (!theme) throw new AgentError("not_found", 404);
    return theme;
  }

  async suggestions(): Promise<AgentSuggestion[]> {
    const open = await this.store.openSuggestions();
    const themeIds = new Set((await this.store.themes()).map((theme) => theme.id));
    const shown: AgentSuggestion[] = [];
    for (const suggestion of open) {
      const subject = suggestion.subjectId ? await this.store.subject(suggestion.subjectId) : null;
      if (subject?.state === "done") continue;
      const themeId = subject ? subject.themeId : suggestion.themeId;
      shown.push({ ...suggestion, themeId: themeId && themeIds.has(themeId) ? themeId : null });
    }
    return shown;
  }

  dismissedSuggestions(): Promise<string[]> {
    return this.store.dismissedSuggestionTitles(dismissedSuggestionsShown);
  }

  async suggest(conversationId: string, drafts: AgentSuggestionDraft[]): Promise<{ dismissed: string[] }> {
    const now = this.iso(this.now());
    const dismissed = new Set((await this.store.dismissedSuggestionTitles()).map(sameWords));
    const open = new Map((await this.store.openSuggestions()).map((item) => [sameWords(item.title), item]));
    const refused: string[] = [];
    const placed = new Set<string>();
    const here = await this.store.themeIdOfConversation(conversationId);
    for (const [position, draft] of drafts.entries()) {
      const words = sameWords(draft.title);
      if (placed.has(words)) continue;
      placed.add(words);
      if (dismissed.has(words)) {
        refused.push(draft.title);
        continue;
      }
      const subject = draft.subjectId ? await this.store.subject(draft.subjectId) : null;
      const theme = draft.themeId ? await this.store.theme(draft.themeId) : null;
      const known = {
        ...draft,
        position,
        subjectId: subject?.id ?? null,
        themeId: subject ? subject.themeId : (theme?.id ?? here),
      };
      const current = open.get(words);
      open.delete(words);
      if (current) await this.store.updateSuggestion(current.id, known);
      else await this.store.addSuggestion(conversationId, known, now);
    }
    for (const stale of open.values()) await this.store.moveSuggestion(stale.id, "open", "replaced", now);
    return { dismissed: refused };
  }

  async startSuggestion(id: string): Promise<AgentSubject> {
    const suggestion = await this.store.openSuggestion(id);
    if (!suggestion) throw new AgentError("already_decided", 409);
    await this.assertCanStart();
    const before = suggestion.subjectId ? await this.store.subject(suggestion.subjectId) : null;
    if (before?.state === "done") throw new AgentError("already_decided", 409);
    if (before && this.runner.isRunning(before.conversationId)) throw new AgentError("busy", 409);
    const now = this.iso(this.now());
    if (!(await this.store.moveSuggestion(id, "open", "started", now))) throw new AgentError("already_decided", 409);
    const text = agentStartMessage(suggestion);
    if (!before) {
      const theme = suggestion.themeId ? await this.store.theme(suggestion.themeId) : null;
      return this.openSubject(suggestion.title, theme?.id ?? null, text);
    }
    try {
      await this.send(before.conversationId, text);
    } catch {
      await this.store.moveSuggestion(id, "started", "open", now);
      throw new AgentError("busy", 409);
    }
    return this.updateSubject(before.id, { state: "working" });
  }

  async dismissSuggestion(id: string): Promise<void> {
    if (!(await this.store.moveSuggestion(id, "open", "dismissed", this.iso(this.now()))))
      throw new AgentError("already_decided", 409);
  }

  async restoreSuggestion(id: string): Promise<void> {
    if (!(await this.store.moveSuggestion(id, "dismissed", "open", this.iso(this.now()))))
      throw new AgentError("already_decided", 409);
  }

  private async assertCanStart(): Promise<void> {
    if ((await this.config()).status !== "on") throw new AgentError("agent_paused", 409);
    if (await this.overCap()) throw new AgentError("agent_cap_reached", 409);
  }

  async recentDone(): Promise<AgentDone[]> {
    return this.store.doneSince(this.iso(this.now() - doneWindowMs));
  }

  async notes(subjectId: string) {
    return this.store.notes(subjectId);
  }

  async recentConversations(hours: number): Promise<RecentConversation[]> {
    const since = this.now() - hours * 60 * 60_000;
    const own = await this.conversationIds();
    const listed = await this.repository.listConversations({ limit: recentConversationsScanned });
    const recent = listed
      .filter((conversation) => !own.has(conversation.id) && Date.parse(conversation.updatedAt) >= since)
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .slice(0, recentConversationsListed);
    const result: RecentConversation[] = [];
    for (const conversation of recent) {
      const turns = conversationTurns(await this.repository.listMessages(conversation.id));
      if (turns.length === 0) continue;
      const firstAsk = turns.find((turn) => turn.role === "person");
      const lastAsk = turns.findLast((turn) => turn.role === "person");
      const lastAnswer = turns.findLast((turn) => turn.role === "assistant");
      result.push({
        id: conversation.id,
        title: conversation.title || firstAsk?.text.slice(0, 80) || "",
        kind: conversation.kind,
        link: `/c/${conversation.id}`,
        updatedAt: conversation.updatedAt,
        messages: turns.length,
        firstAsk: clip(firstAsk?.text ?? "", 400),
        lastAsk: lastAsk && lastAsk !== firstAsk ? clip(lastAsk.text, 400) : "",
        lastAnswer: clipStart(lastAnswer?.text ?? "", 600),
      });
    }
    return result;
  }

  async conversationTranscript(conversationId: string): Promise<ConversationTranscript> {
    if (await this.owns(conversationId)) throw new AgentError("own_conversation", 400);
    const conversation = await this.repository.getConversation(conversationId);
    if (!conversation || conversation.incognito) throw new AgentError("not_found", 404);
    const turns = conversationTurns(await this.repository.listMessages(conversationId));
    const kept: ConversationTurn[] = [];
    let size = 0;
    for (const turn of [...turns].reverse()) {
      const text = clip(turn.text, turn.role === "person" ? 2000 : 3000);
      size += text.length;
      if (size > transcriptBudget && kept.length > 0) break;
      kept.unshift({ role: turn.role, at: turn.at, text });
    }
    return {
      id: conversation.id,
      title: conversation.title,
      link: `/c/${conversation.id}`,
      omittedEarlier: turns.length - kept.length,
      turns: kept,
    };
  }

  async locale(): Promise<Locale> {
    return (await this.person()).locale;
  }

  async state(): Promise<PersonalAgentState> {
    const config = await this.ensureHome(await this.config());
    const person = await this.person();
    const ids = await this.conversationIds();
    const subjects = await this.store.subjects(this.iso(this.now() - doneSubjectsWindowMs));
    const pending = await this.pendingByConversationOrSubject(ids);
    const spent = await this.spentThisMonth(ids);
    const themes = await this.store.themes();
    const themeIds = new Set(themes.map((theme) => theme.id));
    return {
      status: config.status,
      schedule: config.schedule,
      wakeOnEvents: config.wakeOnEvents,
      calls: config.calls,
      timeZone: person.timeZone,
      homeConversationId: config.homeConversationId,
      capMicros: config.capMicros,
      spentMicros: spent,
      postsAlone: config.postsAlone,
      overCap: spent >= config.capMicros,
      subjects: subjects.map((subject) => ({
        ...subject,
        themeId: subject.themeId && themeIds.has(subject.themeId) ? subject.themeId : null,
        waitingApprovals: pending.get(subject.id)?.size ?? 0,
      })),
      themes,
      themeProposal: await this.store.openThemeProposal(),
      suggestions: await this.suggestions(),
      done: await this.recentDone(),
      now: await this.nowList(ids, subjects, themes),
      upcoming: await this.upcoming(ids, subjects, null),
    };
  }

  async update(body: UpdatePersonalAgentBody): Promise<PersonalAgentState> {
    const current = await this.config();
    const firstStart = current.status === "off" && body.status === "on";
    const next: StoredAgent = {
      ...current,
      ...(body.status ? { status: body.status } : {}),
      ...(body.schedule ? { schedule: body.schedule } : {}),
      ...(body.capMicros ? { capMicros: body.capMicros } : {}),
      ...(body.wakeOnEvents !== undefined ? { wakeOnEvents: body.wakeOnEvents } : {}),
      ...(body.calls ? { calls: body.calls } : {}),
      ...(body.postsAlone
        ? { postsAlone: current.postsAlone.filter((place) => body.postsAlone?.some((kept) => samePlace(kept, place))) }
        : {}),
    };
    if (next.status === "off") {
      await this.settings.write(personalAgentKey, next);
      return this.state();
    }
    const withHome = await this.ensureHome(next, true);
    await this.settings.write(personalAgentKey, withHome);
    if (body.status !== undefined || body.schedule !== undefined) await this.syncTasks(withHome);
    if (withHome.status === "paused") await this.stopAll();
    if (firstStart) await this.runNow("brief").catch(() => undefined);
    return this.state();
  }

  async runNow(kind: "brief" | "check" | "memory"): Promise<void> {
    const config = await this.config();
    if (config.status !== "on") throw new AgentError("agent_paused", 409);
    if (await this.overCap()) throw new AgentError("agent_cap_reached", 409);
    if (kind === "memory") {
      const pass = (await this.tasks.list()).find((item) => item.prompt === agentMemoryTrigger);
      if (!pass || !this.memory) throw new AgentError("agent_not_scheduled", 409);
      if (this.runner.hasActiveTurns()) throw new AgentError("busy", 409);
      await this.tasks.runNow(pass.id);
      return;
    }
    const tasks = (await this.tasks.list()).filter((item) => agentTriggerOf(item.prompt) !== null);
    const task = tasks.find((item) => agentTriggerOf(item.prompt) === kind) ?? tasks[0];
    if (!task) throw new AgentError("agent_not_scheduled", 409);
    if (config.homeConversationId && this.runner.isRunning(config.homeConversationId))
      throw new AgentError("busy", 409);
    await this.tasks.runNow(task.id);
  }

  async wakeForEvents(): Promise<void> {
    const config = await this.config();
    if (config.status !== "on" || !config.homeConversationId) return;
    if (this.runner.isRunning(config.homeConversationId) || (await this.overCap())) return;
    await this.send(config.homeConversationId, agentEventTrigger);
  }

  notebook(): Promise<AgentNotebook> {
    return this.settings.read(notebookKey, AgentNotebook);
  }

  async writeNotebook(text: string): Promise<void> {
    await this.settings.write(notebookKey, { text, updatedAt: this.iso(this.now()) });
  }

  private async wakeTasks(): Promise<Task[]> {
    return (await this.tasks.list())
      .filter((task) => task.nextRunAt !== null && agentWakeReason(task.prompt) !== null)
      .sort((a, b) => (a.nextRunAt ?? "").localeCompare(b.nextRunAt ?? ""));
  }

  async plannedWakes(): Promise<PlannedWake[]> {
    return (await this.wakeTasks()).map((task) => ({
      at: task.nextRunAt ?? "",
      reason: agentWakeReason(task.prompt) ?? task.title,
    }));
  }

  planWake(conversationId: string, input: { date: string; time: string; reason: string }): Promise<string> {
    const plan = () => this.addWake(conversationId, input);
    const next = this.wakePlans.then(plan, plan);
    this.wakePlans = next.catch(() => undefined);
    return next;
  }

  private async addWake(
    conversationId: string,
    input: { date: string; time: string; reason: string },
  ): Promise<string> {
    const { timeZone } = await this.person();
    const { schedule: hours } = await this.config();
    const schedule = TaskSchedule.safeParse({ kind: "once", date: input.date, time: input.time });
    if (!schedule.success) throw new AgentError("wake_time_invalid", 400);
    const at = nextRunAfter(schedule.data, timeZone, this.now());
    if (at === null) throw new AgentError("wake_in_the_past", 400);
    if (at - this.now() > maxAgentWakeDays * dayMs) throw new AgentError("wake_too_far", 400);
    if (!inAgentHours(hours, timeZone, at)) throw new AgentError("wake_outside_the_agent_hours", 400);
    if ((await this.wakeTasks()).length >= maxAgentWakes) throw new AgentError("too_many_wakes", 409);
    const prompt = agentWakeMessage(input.reason);
    await this.tasks.add({
      conversationId,
      timeZone,
      run: { title: (agentWakeReason(prompt) ?? input.reason).slice(0, 120), prompt, schedule: schedule.data },
    });
    return this.iso(at);
  }

  async currentRun(conversationId: string): Promise<AgentMessageTrigger | null> {
    const history = await this.repository.listMessages(conversationId);
    const answer = history.findLast((message) => message.role === "assistant");
    return answer ? agentRunOf(history, answer.id) : null;
  }

  private async runOf(conversationId: string, messageId: string): Promise<AgentMessageTrigger | null> {
    return agentRunOf(await this.repository.listMessages(conversationId), messageId);
  }

  async openedApps(conversationId: string, connected: string[]): Promise<OpenedApp[]> {
    return openedApps(await this.repository.listMessages(conversationId), connected);
  }

  async outcomes(conversationId: string): Promise<OwnMessageOutcome[]> {
    const history = await this.repository.listMessages(conversationId);
    return ownMessageOutcomes(history, await this.store.reactions(conversationId), this.now());
  }

  takeUnsent(conversationId: string): string | null {
    const note = this.unsent.get(conversationId) ?? null;
    this.unsent.delete(conversationId);
    return note;
  }

  async nextRunAt(): Promise<number | null> {
    const times = (await this.tasks.list()).flatMap((task) => (task.nextRunAt ? [Date.parse(task.nextRunAt)] : []));
    return times.length > 0 ? Math.min(...times) : null;
  }

  isRunning(conversationId: string): boolean {
    return this.runner.isRunning(conversationId);
  }

  async stop(conversationId: string): Promise<void> {
    if (!(await this.owns(conversationId))) throw new AgentError("not_found", 404);
    this.runner.stop(conversationId);
  }

  async createSubject(title: string, themeId: string | null = null, request?: string): Promise<AgentSubject> {
    if (request === undefined) return this.openSubject(title, themeId, agentOpenTrigger);
    await this.assertCanStart();
    return this.openSubject(title, themeId, request);
  }

  private async openSubject(title: string, themeId: string | null, text: string): Promise<AgentSubject> {
    const config = await this.config();
    const canStart = config.status === "on" && !(await this.overCap());
    const created = await this.upsertSubject(null, {
      title,
      themeId,
      state: canStart ? "working" : "waiting",
      statusLine: "",
    });
    if (!canStart) return { ...created, waitingApprovals: 0 };
    try {
      await this.send(created.conversationId, text);
      return { ...created, waitingApprovals: 0 };
    } catch {
      const waiting = await this.store.updateSubject(created.id, { state: "waiting" }, this.iso(this.now()));
      return { ...(waiting ?? created), waitingApprovals: 0 };
    }
  }

  async updateSubject(id: string, body: UpdateAgentSubjectBody): Promise<AgentSubject> {
    if (body.themeId && !(await this.store.theme(body.themeId))) throw new AgentError("theme_not_found", 404);
    const patch: SubjectPatch = { ...body };
    const updated = await this.store.updateSubject(id, patch, this.iso(this.now()));
    if (!updated) throw new AgentError("not_found", 404);
    if (body.title) await this.repository.updateConversation(updated.conversationId, { title: body.title });
    const pending = await this.pendingByConversationOrSubject(await this.conversationIds());
    return { ...updated, waitingApprovals: pending.get(updated.id)?.size ?? 0 };
  }

  async subjectDetail(id: string): Promise<AgentSubjectDetail> {
    const subject = await this.store.subject(id);
    if (!subject) throw new AgentError("not_found", 404);
    const ids = await this.conversationIds();
    const pending = await this.pendingByConversationOrSubject(ids);
    const approvalIds = [...(pending.get(subject.id) ?? new Set<string>())];
    return {
      subject: { ...subject, waitingApprovals: approvalIds.length },
      notes: await this.store.notes(subject.id),
      approvalIds,
      upcoming: await this.upcoming(ids, [subject], subject.conversationId),
    };
  }

  async undo(doneId: string) {
    const entry = await this.store.done(doneId);
    if (!entry) throw new AgentError("not_found", 404);
    if (entry.kind === "memory" && !entry.undoneAt) {
      try {
        await this.memory?.undo(entry);
      } catch (error) {
        if (error instanceof MemoryChangeError) throw new AgentError(error.code, 409);
        throw error;
      }
    }
    if (entry.kind === "theme" && !entry.undoneAt) {
      const change = await this.store.themeChange(entry.id);
      if (change)
        await this.updateTheme(change.themeId, {
          name: change.name,
          emoji: change.emoji,
          instructions: change.instructions,
        });
    }
    const done = await this.store.markUndone(doneId, this.iso(this.now()));
    if (!done) throw new AgentError("not_found", 404);
    return done;
  }

  async upsertSubject(conversationId: string | null, input: AgentSubjectInput): Promise<StoredSubject> {
    return (await this.saveSubject(conversationId, input)).subject;
  }

  async saveSubject(
    conversationId: string | null,
    input: AgentSubjectInput,
  ): Promise<{ subject: StoredSubject; note: NotePlacement }> {
    const now = this.iso(this.now());
    let subject: StoredSubject | null;
    let before: StoredSubject | null = null;
    if (input.subjectId) {
      before = await this.store.subject(input.subjectId);
      if (!before) throw new AgentError("subject_not_found", 404);
    }
    if (input.themeId && !(await this.store.theme(input.themeId))) throw new AgentError("theme_not_found", 404);
    if (asksFromElsewhere(conversationId, before, input) && !(before && (await this.hasOpenQuestion(before))))
      throw new AgentError("note_required", 400);
    if (input.subjectId) {
      subject = await this.store.updateSubject(
        input.subjectId,
        {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.icon !== undefined ? { icon: input.icon } : {}),
          ...(input.state !== undefined ? { state: input.state } : {}),
          ...(input.statusLine !== undefined ? { statusLine: input.statusLine } : {}),
          ...(input.sources !== undefined ? { sources: input.sources } : {}),
          ...(input.people !== undefined ? { people: input.people } : {}),
          ...(input.themeId !== undefined ? { themeId: input.themeId } : {}),
        },
        now,
      );
      if (!subject) throw new AgentError("subject_not_found", 404);
      if (input.title) await this.repository.updateConversation(subject.conversationId, { title: input.title });
    } else {
      if (!input.title) throw new AgentError("title_required", 400);
      const conversation = await this.repository.createConversation({
        kind: "chat",
        projectId: null,
        model: { ...autoSelection },
        effort: null,
      });
      await this.repository.updateConversation(conversation.id, { title: input.title });
      subject = await this.store.createSubject({
        conversationId: conversation.id,
        title: input.title,
        icon: input.icon ?? "other",
        state: input.state ?? "working",
        statusLine: input.statusLine ?? "",
        sources: input.sources ?? [],
        people: input.people ?? [],
        themeId:
          input.themeId !== undefined
            ? input.themeId
            : conversationId
              ? await this.store.themeIdOfConversation(conversationId)
              : null,
        now,
      });
      this.known?.add(conversation.id);
    }
    const note =
      input.note && conversationId !== subject.conversationId ? await this.placeNote(subject, input.note, now) : "none";
    if (conversationId) {
      this.focus.set(conversationId, subject.id);
      this.recordChange(conversationId, subject, before, note === "added");
    }
    return { subject, note };
  }

  private async placeNote(subject: StoredSubject, text: string, now: string): Promise<NotePlacement> {
    const last = (await this.store.notes(subject.id)).at(-1) ?? null;
    const recent = last !== null && Date.parse(now) - Date.parse(last.at) < noteMergeWindowMs;
    const answeredAt = recent ? await this.lastAnswerAt(subject.conversationId) : null;
    const target = noteTarget(last, answeredAt, now);
    if (target) {
      await this.store.rewriteNote(target, text);
      return "rewritten";
    }
    await this.store.addNote(subject.id, text, now);
    return "added";
  }

  private async hasOpenQuestion(subject: StoredSubject): Promise<boolean> {
    const last = (await this.store.notes(subject.id)).at(-1);
    if (last) {
      const answeredAt = await this.lastAnswerAt(subject.conversationId);
      if (!answeredAt || answeredAt <= last.at) return true;
    }
    const pending = (await this.approvals.listPending()).map((approval) => approval.id);
    const linked = await this.store.subjectsOfApprovals(pending);
    return [...linked.values()].includes(subject.id);
  }

  private async lastAnswerAt(conversationId: string): Promise<string | null> {
    const stored = await this.repository.listMessages(conversationId);
    const answers = stored.filter((message) => {
      if (message.role !== "user") return false;
      const text = messageText(message);
      return text.length > 0 && agentMessageTriggerOf(text) === null;
    });
    return answers.at(-1)?.createdAt ?? null;
  }

  private recordChange(
    conversationId: string,
    subject: StoredSubject,
    before: StoredSubject | null,
    noted: boolean,
  ): void {
    const changed =
      before === null || noted || before.state !== subject.state || before.statusLine !== subject.statusLine;
    const turn = this.changes.get(conversationId) ?? new Map<string, SubjectChange>();
    const previous = turn.get(subject.id);
    turn.set(subject.id, {
      created: (previous?.created ?? false) || before === null,
      needsYou: subject.state === "needs_you" && (before?.state !== "needs_you" || (previous?.needsYou ?? false)),
      changed: (previous?.changed ?? false) || changed,
    });
    this.changes.set(conversationId, turn);
  }

  async setStatus(conversationId: string, input: AgentStatusInput): Promise<void> {
    const previous = this.live.get(conversationId);
    const subject = input.subjectId
      ? await this.store.subject(input.subjectId)
      : await this.store.subjectOfConversation(conversationId);
    if (subject) this.focus.set(conversationId, subject.id);
    this.live.set(conversationId, {
      conversationId,
      subjectId: subject?.id ?? null,
      title: input.title,
      step: input.step ?? null,
      done: input.done ?? null,
      total: input.total ?? null,
      startedAt: previous?.startedAt ?? this.iso(this.now()),
    });
  }

  async logDone(conversationId: string, text: string, subjectId: string | null) {
    const subject = subjectId ? await this.store.subject(subjectId) : null;
    return this.store.addDone({
      subjectId: subject?.id ?? (await this.store.subjectOfConversation(conversationId))?.id ?? null,
      conversationId,
      text,
      now: this.iso(this.now()),
    });
  }

  async holdFor(conversationId: string, text: string): Promise<number | null> {
    if (agentMessageTriggerOf(text)) return null;
    if (!(await this.owns(conversationId))) return null;
    if (await this.isMemoryPass(conversationId)) return null;
    return this.turnHoldMs;
  }

  typingHoldMs(): number {
    return this.turnHoldMs * 2;
  }

  async lastPersonMessageId(conversationId: string): Promise<string | null> {
    const history = await this.repository.listMessages(conversationId);
    const lastUser = [...history].reverse().find((message) => message.role === "user");
    if (!lastUser) return null;
    const text = lastUser.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
    return agentMessageTriggerOf(text) ? null : lastUser.id;
  }

  async reactToCard(approvalId: string, reaction: AgentCardReaction, forGood = false): Promise<Approval> {
    const approval = (await this.approvals.listPending()).find((candidate) => candidate.id === approvalId);
    if (!approval || !(await this.owns(approval.conversationId))) throw new AgentError("not_found", 404);
    if (reaction === "later" && this.approvals.isParked(approval.id)) {
      const postponed = await this.approvals.postpone(approval.id);
      if (!postponed) throw new AgentError("already_decided", 409);
      return postponed;
    }
    if (reaction === "later") this.later.add(approval.conversationId);
    const always = reaction === "ok" && forGood ? allowForGood(approval) : null;
    const decided = await this.approvals.decide(
      approval.id,
      always?.decision ?? (reaction === "ok" ? "allow_once" : "deny"),
      always?.choice,
    );
    if (!decided) {
      this.later.delete(approval.conversationId);
      throw new AgentError("already_decided", 409);
    }
    return decided;
  }

  async bubbleReactions(conversationId: string): Promise<AgentBubbleReaction[]> {
    if (!(await this.owns(conversationId))) throw new AgentError("not_found", 404);
    return this.store.reactions(conversationId);
  }

  async reactToBubble(body: ReactToBubbleBody): Promise<AgentBubbleReaction[]> {
    const { conversationId, messageId, bubbleId, emoji } = body;
    const message = (await this.owns(conversationId)) ? await this.repository.getMessage(messageId) : null;
    const known =
      message?.conversationId === conversationId && agentBubbles(message).some((bubble) => bubble.id === bubbleId);
    if (!known) throw new AgentError("not_found", 404);
    if (emoji === null) await this.store.unreact(messageId, bubbleId);
    else await this.store.react(conversationId, { messageId, bubbleId, emoji, at: this.iso(this.now()) });
    return this.store.reactions(conversationId);
  }

  async newReactions(conversationId: string): Promise<{ emoji: string; text: string }[]> {
    const reactions = await this.store.reactions(conversationId);
    if (reactions.length === 0) return [];
    const history = await this.repository.listMessages(conversationId);
    const answered = history.findLast((message) => message.role === "assistant" && message.status === "done");
    const texts = new Map(
      history.flatMap((message) =>
        agentBubbles(message).map((bubble) => [`${message.id} ${bubble.id}`, bubble.text] as const),
      ),
    );
    return reactions
      .filter((reaction) => !answered || reaction.at > answered.createdAt)
      .slice(-maxReactionsTold)
      .flatMap(({ messageId, bubbleId, emoji }) => {
        const text = texts.get(`${messageId} ${bubbleId}`);
        return text === undefined ? [] : [{ emoji, text }];
      });
  }

  async postsAloneIn(place: ApprovalPlace): Promise<boolean> {
    return (await this.config()).postsAlone.some((kept) => samePlace(kept, place));
  }

  async postAloneFrom(approvalId: string): Promise<Approval> {
    const approval = (await this.approvals.listPending()).find((candidate) => candidate.id === approvalId);
    if (!approval || !(await this.owns(approval.conversationId))) throw new AgentError("not_found", 404);
    const place = approval.place;
    if (!place) throw new AgentError("not_a_channel", 409);
    const added = AgentPostPlace.safeParse({ ...place, app: approval.source.slice(0, 120) });
    if (!added.success) throw new AgentError("not_a_channel", 409);
    const before = await this.config();
    const known = before.postsAlone.some((kept) => samePlace(kept, place));
    if (!known && before.postsAlone.length >= maxAgentPostPlaces) throw new AgentError("too_many_channels", 409);
    const decided = await this.approvals.decide(approval.id, "allow_once");
    if (!decided) throw new AgentError("already_decided", 409);
    await this.keepPlace(added.data).catch(() => undefined);
    return decided;
  }

  private async keepPlace(place: AgentPostPlace): Promise<void> {
    const config = await this.config();
    if (config.postsAlone.some((kept) => samePlace(kept, place))) return;
    if (config.postsAlone.length >= maxAgentPostPlaces) return;
    await this.settings.write(personalAgentKey, { ...config, postsAlone: [...config.postsAlone, place] });
  }

  laterOutput(call: { conversationId: string; output: string; isError: boolean }): string | null {
    if (!call.isError || !this.later.has(call.conversationId)) return null;
    this.later.delete(call.conversationId);
    return agentLaterOutput;
  }

  async subjectInFocus(conversationId: string): Promise<string | null> {
    return this.focus.get(conversationId) ?? (await this.store.subjectOfConversation(conversationId))?.id ?? null;
  }

  async onApproval(approval: Approval): Promise<void> {
    if (approval.status !== "pending") return;
    if (!(await this.owns(approval.conversationId))) return;
    const subjectId = await this.subjectInFocus(approval.conversationId);
    if (!subjectId) return;
    await this.store.linkApproval(approval.id, subjectId, this.iso(this.now()));
    await this.store.updateSubject(subjectId, { state: "needs_you" }, this.iso(this.now()));
  }

  async onTurnEnd(turn: Pick<EndedTurn, "conversationId" | "messageId" | "status">): Promise<void> {
    const changes = this.changes.get(turn.conversationId) ?? new Map<string, SubjectChange>();
    this.live.delete(turn.conversationId);
    this.focus.delete(turn.conversationId);
    this.changes.delete(turn.conversationId);
    this.later.delete(turn.conversationId);
    const call = this.takeCall(turn.conversationId);
    if (await this.isMemoryPass(turn.conversationId)) {
      await this.memory?.finishPass(turn.conversationId, turn.status);
      return;
    }
    if (!(await this.owns(turn.conversationId))) return;
    const message = await this.repository.getMessage(turn.messageId);
    if (turn.status !== "done") {
      this.unsent.delete(turn.conversationId);
      return;
    }
    const run = await this.runOf(turn.conversationId, turn.messageId);
    const hasSpoken = spoke(message);
    const event = this.notify
      ? withCall(
          await this.pushFor(turn.conversationId, turn.messageId, run, changes, hasSpoken),
          hasSpoken ? call : null,
          turn.messageId,
        )
      : null;
    if (event) await this.notify?.(event);
    if (this.unsent.has(turn.conversationId)) await this.askAboutUnsent(turn.conversationId);
  }

  private async askAboutUnsent(conversationId: string): Promise<void> {
    if ((await this.config()).status !== "on" || (await this.overCap())) {
      this.unsent.delete(conversationId);
      return;
    }
    await this.send(conversationId, agentUnsentTrigger).catch(() => this.unsent.delete(conversationId));
  }

  async silencedParts(conversationId: string, parts: MessagePart[], messageId: string): Promise<MessagePart[]> {
    this.unsent.delete(conversationId);
    if (!parts.some((part) => part.type === "text")) return parts;
    if (!(await this.owns(conversationId)) || (await this.isMemoryPass(conversationId))) return parts;
    const run = await this.runOf(conversationId, messageId);
    if (!parts.some(isChatReply)) {
      if (!isAgentOwnRun(run)) return parts;
      const note = parts
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n")
        .trim();
      if (run !== "unsent" && note.length >= forgottenMessageChars) this.unsent.set(conversationId, note);
    }
    return parts.map((part) => (part.type === "text" ? { type: "reasoning" as const, text: part.text } : part));
  }

  private async pushFor(
    conversationId: string,
    messageId: string,
    run: AgentMessageTrigger | null,
    changes: Map<string, SubjectChange>,
    spokeToPerson: boolean,
  ): Promise<AgentPushEvent | null> {
    const touched: { subject: StoredSubject; change: SubjectChange }[] = [];
    for (const [id, change] of changes) {
      const subject = await this.store.subject(id);
      if (subject) touched.push({ subject, change });
    }
    const own = await this.store.subjectOfConversation(conversationId);
    const theme = own ? null : await this.store.themeOfConversation(conversationId);
    const pathOf = (subjects: StoredSubject[]) => {
      const only = subjects.length === 1 ? subjects[0] : undefined;
      if (only) return agentSubjectLink(only.id);
      if (own) return agentSubjectLink(own.id);
      return theme ? agentThemeLink(theme.id) : "/agents";
    };
    const needs = touched
      .filter((item) => item.change.needsYou && item.subject.state === "needs_you")
      .map((item) => item.subject);
    if (needs.length > 0)
      return { kind: "needs_you", messageId, titles: needs.map((item) => item.title), path: pathOf(needs) };
    if (!spokeToPerson) return null;
    const changed = touched.filter((item) => item.change.changed).map((item) => item.subject);
    if (run === "brief")
      return { kind: "brief", messageId, titles: changed.map((item) => item.title), path: "/agents" };
    if (isAgentOwnRun(run))
      return { kind: "news", messageId, titles: changed.map((item) => item.title), path: pathOf(changed) };
    if (run === "open" && own)
      return { kind: "answered", messageId, titles: [own.title], path: agentSubjectLink(own.id) };
    return null;
  }

  async overCap(): Promise<boolean> {
    const config = await this.config();
    return (await this.spentThisMonth(await this.conversationIds())) >= config.capMicros;
  }

  async mayRunAlone(conversationId: string): Promise<boolean> {
    if (!(await this.owns(conversationId)) || (await this.config()).status !== "on") return false;
    return !(await this.overCap());
  }

  async turnRefusal(conversationId: string): Promise<string | null> {
    if (!(await this.owns(conversationId))) return null;
    if (await this.isMemoryPass(conversationId)) return this.memoryPassRefusal(conversationId);
    return (await this.overCap()) ? "agent_cap_reached" : null;
  }

  private async ensureHome(config: StoredAgent, create = false): Promise<StoredAgent> {
    if (config.status === "off" && !create) return config;
    if (config.homeConversationId && (await this.repository.getConversation(config.homeConversationId))) return config;
    const locale = await this.locale();
    const conversation = await this.repository.createConversation({
      kind: "chat",
      projectId: null,
      model: { ...autoSelection },
      effort: null,
    });
    await this.repository.updateConversation(conversation.id, { title: translate(locale, "personalAgent.home") });
    const next = { ...config, homeConversationId: conversation.id };
    await this.settings.write(personalAgentKey, next);
    this.known = null;
    if (config.homeConversationId && config.status !== "off") await this.syncTasks(next);
    return next;
  }

  private async syncTasks(config: StoredAgent): Promise<void> {
    if (!config.homeConversationId) return;
    const person = await this.person();
    const runs: AgentTaskSpec[] = agentRunTimes(config.schedule).map((run) => ({
      title:
        run.kind === "brief"
          ? translate(person.locale, "personalAgent.task.brief")
          : translate(person.locale, "personalAgent.task.check", { time: run.time }),
      prompt: agentTriggers[run.kind],
      schedule:
        config.schedule.weekend === "rest"
          ? ({ kind: "weekdays", time: run.time } as const)
          : ({ kind: "daily", time: run.time } as const),
    }));
    if (this.memory) runs.push(this.memoryPassRun(person.locale));
    await this.tasks.replace({
      conversationId: config.homeConversationId,
      timeZone: person.timeZone,
      runs,
      paused: config.status !== "on",
    });
  }

  private async stopAll(): Promise<void> {
    for (const id of await this.conversationIds()) this.runner.stop(id);
  }

  private async spentThisMonth(ids: Set<string>): Promise<number> {
    if (ids.size === 0) return 0;
    const rows = await this.db
      .select({ usageJson: messages.usageJson })
      .from(messages)
      .where(
        and(
          inArray(messages.conversationId, [...ids]),
          isNotNull(messages.usageJson),
          gte(messages.createdAt, monthStart(this.now())),
        ),
      );
    let total = 0;
    for (const row of rows) {
      if (!row.usageJson) continue;
      try {
        const usage = Usage.safeParse(JSON.parse(row.usageJson));
        if (usage.success) total += usage.data.costMicros ?? 0;
      } catch {
        continue;
      }
    }
    return total;
  }

  private async pendingByConversationOrSubject(ids: Set<string>): Promise<Map<string, Set<string>>> {
    const pending = (await this.approvals.listPending()).filter((approval) => ids.has(approval.conversationId));
    const linked = await this.store.subjectsOfApprovals(pending.map((approval) => approval.id));
    const result = new Map<string, Set<string>>();
    const subjects = await this.store.subjects(this.iso(0));
    const byConversation = new Map(subjects.map((subject) => [subject.conversationId, subject.id]));
    for (const approval of pending) {
      const subjectId = linked.get(approval.id) ?? byConversation.get(approval.conversationId);
      if (!subjectId) continue;
      const set = result.get(subjectId) ?? new Set<string>();
      set.add(approval.id);
      result.set(subjectId, set);
    }
    return result;
  }

  private async nowList(ids: Set<string>, subjects: StoredSubject[], themes: AgentTheme[]): Promise<AgentNow[]> {
    const list: AgentNow[] = [];
    for (const id of ids) {
      if (!this.runner.isRunning(id)) {
        this.live.delete(id);
        continue;
      }
      const stated = this.live.get(id);
      const subject = subjects.find((item) => item.conversationId === id) ?? null;
      const step = await this.currentStep(id);
      list.push(
        stated
          ? { ...stated, step: stated.step ?? step.label }
          : {
              conversationId: id,
              subjectId: subject?.id ?? null,
              title: subject?.title ?? themes.find((theme) => theme.conversationId === id)?.name ?? "",
              step: step.label,
              done: null,
              total: null,
              startedAt: step.startedAt ?? this.iso(this.now()),
            },
      );
    }
    return list;
  }

  private async currentStep(conversationId: string): Promise<{ label: string | null; startedAt: string | null }> {
    const history = await this.repository.listMessages(conversationId);
    const last = history[history.length - 1];
    if (!last || last.role !== "assistant") return { label: null, startedAt: null };
    const tools = last.parts.flatMap((part) => (part.type === "tool" ? [part] : []));
    const latest = tools[tools.length - 1];
    if (!latest) return { label: null, startedAt: last.createdAt };
    const locale = await this.locale();
    const step = serviceStepText(latest, (key, vars) => translate(locale, key, vars), this.mailPerson);
    return { label: step ?? latest.label ?? latest.title ?? null, startedAt: last.createdAt };
  }

  private async upcoming(
    ids: Set<string>,
    subjects: StoredSubject[],
    onlyConversation: string | null,
  ): Promise<AgentUpcoming[]> {
    const config = await this.config();
    const list: AgentUpcoming[] = [];
    if (onlyConversation === null && config.status === "on") {
      const next = (await this.tasks.list())
        .filter((task) => task.nextRunAt && agentTriggerOf(task.prompt) !== null)
        .sort((a, b) => (a.nextRunAt ?? "").localeCompare(b.nextRunAt ?? ""))[0];
      if (next?.nextRunAt)
        list.push({
          at: next.nextRunAt,
          kind: agentTriggerOf(next.prompt) ?? "check",
          title: next.title,
          subjectId: null,
          taskId: null,
        });
    }
    const wakes = (await this.wakeTasks()).filter(
      (task) => onlyConversation === null || task.conversationId === onlyConversation,
    );
    const scheduled: Task[] = [
      ...wakes,
      ...(await this.tasks.scheduledIn(onlyConversation ? [onlyConversation] : [...ids])),
    ];
    const byConversation = new Map(subjects.map((subject) => [subject.conversationId, subject.id]));
    for (const task of scheduled) {
      if (!task.nextRunAt) continue;
      list.push({
        at: task.nextRunAt,
        kind: "task",
        title: task.title,
        subjectId: task.conversationId ? (byConversation.get(task.conversationId) ?? null) : null,
        taskId: task.owner === "agent" ? null : task.id,
      });
    }
    return list.sort((a, b) => a.at.localeCompare(b.at)).slice(0, 6);
  }

  private iso(at: number): string {
    return new Date(at).toISOString();
  }
}
