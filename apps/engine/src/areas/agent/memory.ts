import { z } from "zod";
import {
  MemoryTopic,
  agentStandingParts,
  agentToolNames,
  maxMemoryEvidence,
  type AgentDone,
  type Conversation,
  type Memory,
} from "@polen/shared";
import { translate, type Locale } from "@polen/shared/i18n";
import type { ChatRepository, StoredMessage } from "../../chat/repository.ts";
import type { MemoryStore } from "../personalize/memory/store.ts";
import { maxCoreObserved } from "../personalize/memory/tools.ts";
import type { AgentStore } from "./store.ts";

export const maxNoteChars = 280;
export const maxPendingNotes = 40;
export const maxAgentNotes = 150;
export const maxAgentNotesChars = 15_000;
export const maxNewNotesPerPass = 12;
export const memoryPassReadBudget = 120_000;
const conversationBudget = 24_000;
const maxListedConversations = 40;
const maxListedNotes = 300;
const firstPassLookbackMs = 7 * 24 * 60 * 60_000;
const longestLookbackMs = 72 * 60 * 60_000;
const undoneWindowMs = 30 * 24 * 60 * 60_000;

export const NoteText = z.string().trim().min(8).max(maxNoteChars);

export const LearnInput = z.object({
  text: NoteText.describe("One lasting fact about the person's work, in one sentence, in the person's language."),
  topic: MemoryTopic.describe(
    "team: who works with the person and what they do. projects: work in progress. preferences: how the person likes to receive things. deadlines: recurring dates. requests: who usually asks the person for what. other: anything else lasting.",
  ),
});
export type LearnInput = z.infer<typeof LearnInput>;

const NoteId = z.string().min(1).max(64);
const Summary = z
  .string()
  .trim()
  .min(1)
  .max(140)
  .describe("One short line in the person's language that says what changed, like: Merged two notes about Ana.");
const KeptLayer = z.enum(["core", "index"]);

export const MemoryChangeInput = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("accept"),
    id: NoteId,
    text: NoteText.optional(),
    topic: MemoryTopic.optional(),
    layer: KeptLayer.default("index"),
    summary: Summary,
  }),
  z.object({
    op: z.literal("add"),
    text: NoteText,
    topic: MemoryTopic,
    evidence: z.array(z.string().min(1).max(64)).min(1).max(maxMemoryEvidence),
    layer: KeptLayer.default("index"),
    summary: Summary,
  }),
  z.object({ op: z.literal("correct"), id: NoteId, text: NoteText, topic: MemoryTopic.optional(), summary: Summary }),
  z.object({
    op: z.literal("merge"),
    ids: z.array(NoteId).min(2).max(8),
    text: NoteText,
    topic: MemoryTopic,
    summary: Summary,
  }),
  z.object({ op: z.literal("remove"), id: NoteId, summary: Summary }),
  z.object({ op: z.literal("move"), id: NoteId, layer: KeptLayer, topic: MemoryTopic.optional(), summary: Summary }),
  z.object({ op: z.literal("confirm"), ids: z.array(NoteId).min(1).max(100) }),
]);
export type MemoryChangeInput = z.infer<typeof MemoryChangeInput>;

export const ReviseInput = z.object({ changes: z.array(MemoryChangeInput).min(1).max(30) });

export class MemoryChangeError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

const emailPattern = /[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}/i;
const secretPattern = /\b(password|passwd|senha|passcode|token|api[\s_-]?key|secret|segredo)\b/i;
const longNumberPattern = /\d{8,}/;
const datePattern = /\b(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})\b/g;

export function sensitiveReason(text: string): string | null {
  if (emailPattern.test(text)) return "email_address";
  if (secretPattern.test(text)) return "secret";
  if (longNumberPattern.test(text.replace(datePattern, " ").replace(/[\s.\-()/+]/g, ""))) return "identifying_number";
  return null;
}

function escapeText(value: string): string {
  return value.replace(/[<>&]/g, (character) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[character] ?? character);
}

function clip(text: string, max: number): string {
  const flat = text.trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function sentText(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const text = (input as Record<string, unknown>).text;
  return typeof text === "string" ? text : "";
}

type PassTurn = { role: "person" | "assistant"; at: string; text: string };

function passTurns(stored: StoredMessage[]): PassTurn[] {
  const turns: PassTurn[] = [];
  for (const message of stored) {
    if (message.compareGroup && message.chosen === false) continue;
    const pieces: string[] = [];
    const tools: string[] = [];
    for (const part of agentStandingParts(message.parts)) {
      if (part.type === "text") pieces.push(part.text);
      if (part.type === "artifact") pieces.push(`[made ${part.kind}: ${part.title}]`);
      if (part.type === "attachment") pieces.push(`[attached ${part.name}]`);
      if (part.type === "tool" && part.name === agentToolNames.message) {
        if (part.status === "done") pieces.push(sentText(part.input));
      } else if (part.type === "tool") tools.push(part.name);
    }
    if (tools.length > 0) pieces.push(`[used tools: ${[...new Set(tools)].slice(0, 12).join(", ")}]`);
    const text = pieces.join("\n").trim();
    if (!text) continue;
    turns.push({ role: message.role === "user" ? "person" : "assistant", at: message.createdAt, text });
  }
  return turns;
}

export type PassConversation = { id: string; title: string; kind: string; updatedAt: string; firstAsk: string };

export type AgentMemoryOptions = {
  memory: MemoryStore;
  store: AgentStore;
  repository: ChatRepository;
  now: () => number;
  locale: () => Promise<Locale>;
  homeConversationId: () => Promise<string | null>;
  ownConversationIds: () => Promise<Set<string>>;
  subjectTitle: (conversationId: string) => Promise<string | null>;
  hidden: (conversation: Conversation) => Promise<boolean>;
};

export class AgentMemory {
  private readonly options: AgentMemoryOptions;
  private readonly read = new Map<string, number>();
  private readonly made = new Map<string, number>();
  private readonly added = new Map<string, number>();

  constructor(options: AgentMemoryOptions) {
    this.options = options;
  }

  private iso(at: number): string {
    return new Date(at).toISOString();
  }

  async enabled(): Promise<boolean> {
    return (await this.options.memory.preferences()).enabled;
  }

  async learn(conversationId: string, input: LearnInput): Promise<Memory> {
    if (!(await this.enabled())) throw new MemoryChangeError("memory_off");
    const sensitive = sensitiveReason(input.text);
    if (sensitive) throw new MemoryChangeError(`sensitive_${sensitive}`);
    if ((await this.options.memory.countBy("agent", "pending")) >= maxPendingNotes)
      throw new MemoryChangeError("enough_for_today");
    return this.options.memory.create({
      text: input.text,
      scope: "everywhere",
      projectId: null,
      source: "agent",
      conversationId,
      topic: input.topic,
      layer: "pending",
      evidence: [conversationId],
    });
  }

  async passes(): Promise<Set<string>> {
    return new Set(await this.options.store.memoryPassConversationIds());
  }

  async startPass(conversationId: string): Promise<void> {
    this.read.set(conversationId, 0);
    this.made.set(conversationId, 0);
    this.added.set(conversationId, 0);
    await this.options.store.startMemoryPass(conversationId, this.iso(this.options.now()));
  }

  async finishPass(conversationId: string, status: string): Promise<void> {
    const pass = await this.options.store.memoryPass(conversationId);
    if (!pass || pass.finishedAt) return;
    await this.options.store.finishMemoryPass(
      conversationId,
      status,
      this.made.get(conversationId) ?? 0,
      this.iso(this.options.now()),
    );
    this.read.delete(conversationId);
    this.made.delete(conversationId);
    this.added.delete(conversationId);
  }

  private async since(): Promise<number> {
    const now = this.options.now();
    const last = await this.options.store.lastFinishedMemoryPass();
    if (!last) return now - firstPassLookbackMs;
    return Math.max(Date.parse(last.startedAt), now - longestLookbackMs);
  }

  private async readable(conversation: Conversation | null, passes: Set<string>): Promise<boolean> {
    if (!conversation || conversation.incognito || passes.has(conversation.id)) return false;
    return !(await this.options.hidden(conversation));
  }

  async conversationsSince(): Promise<PassConversation[]> {
    const since = await this.since();
    const passes = await this.passes();
    const own = await this.options.ownConversationIds();
    const home = await this.options.homeConversationId();
    const listed = new Map<string, Conversation>();
    for (const conversation of await this.options.repository.listConversations({ limit: 200 }))
      listed.set(conversation.id, conversation);
    for (const id of own)
      if (!listed.has(id)) {
        const conversation = await this.options.repository.getConversation(id);
        if (conversation) listed.set(id, conversation);
      }
    const recent = [...listed.values()]
      .filter((conversation) => Date.parse(conversation.updatedAt) >= since)
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    const result: PassConversation[] = [];
    for (const conversation of recent) {
      if (result.length >= maxListedConversations) break;
      if (!(await this.readable(conversation, passes))) continue;
      const subject = own.has(conversation.id) ? await this.options.subjectTitle(conversation.id) : null;
      const kind =
        conversation.id === home ? "your main conversation" : subject !== null ? "a subject of yours" : "person's chat";
      let firstAsk = "";
      if (kind === "person's chat") {
        const first = passTurns(await this.options.repository.listMessages(conversation.id)).find(
          (turn) => turn.role === "person",
        );
        firstAsk = clip(first?.text ?? "", 200);
      }
      result.push({
        id: conversation.id,
        title: conversation.title || subject || "",
        kind,
        updatedAt: conversation.updatedAt,
        firstAsk,
      });
    }
    return result;
  }

  async hasNews(): Promise<boolean> {
    if ((await this.options.memory.countBy("agent", "pending")) > 0) return true;
    return (await this.conversationsSince()).length > 0;
  }

  async readConversation(passId: string, conversationId: string): Promise<string> {
    const used = this.read.get(passId) ?? 0;
    if (used >= memoryPassReadBudget) throw new MemoryChangeError("reading_budget_used");
    const conversation = await this.options.repository.getConversation(conversationId);
    if (!(await this.readable(conversation, await this.passes())) || !conversation)
      throw new MemoryChangeError("not_found");
    const turns = passTurns(await this.options.repository.listMessages(conversationId));
    const budget = Math.min(conversationBudget, memoryPassReadBudget - used);
    const kept: string[] = [];
    let size = 0;
    for (const turn of [...turns].reverse()) {
      const line = `<turn role="${turn.role}" at="${turn.at}">${escapeText(clip(turn.text, turn.role === "person" ? 2000 : 3000))}</turn>`;
      size += line.length;
      if (size > budget && kept.length > 0) break;
      kept.unshift(line);
    }
    this.read.set(passId, used + size);
    const omitted = turns.length - kept.length;
    return [
      `<conversation id="${conversation.id}" title="${escapeText(conversation.title)}">`,
      omitted > 0 ? `(${omitted} earlier turns left out)` : "",
      ...kept,
      `</conversation>`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  async context(timeZone: string): Promise<string> {
    const now = this.options.now();
    const localNow = new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "full", timeStyle: "short" }).format(
      new Date(now),
    );
    const last = await this.options.store.lastFinishedMemoryPass();
    const all = (await this.options.memory.list()).filter((memory) => memory.scope === "everywhere");
    const editable = all.filter((memory) => memory.source !== "manual").slice(0, maxListedNotes);
    const manual = all.filter((memory) => memory.source === "manual").slice(0, 100);
    const coreObserved = all.filter((memory) => memory.source === "agent" && memory.layer === "core").length;
    const conversations = await this.conversationsSince();
    const undone = (await this.options.store.memoryDoneSince(this.iso(now - undoneWindowMs))).filter(
      (entry) => entry.undoneAt,
    );
    const noteLine = (memory: Memory) =>
      `- ${memory.id} · ${memory.source} · ${memory.layer} · ${memory.topic ?? "none"} · updated ${memory.updatedAt.slice(0, 10)} · checked ${memory.checkedAt?.slice(0, 10) ?? "never"} · from ${memory.evidence.join(", ") || "unknown"} | ${escapeText(memory.text)}`;
    const conversationLine = (conversation: PassConversation) =>
      `- ${conversation.id} · ${conversation.kind} · "${escapeText(conversation.title)}" · updated ${conversation.updatedAt}${conversation.firstAsk ? ` · first ask: ${escapeText(conversation.firstAsk)}` : ""}`;
    return [
      `<memory_pass>`,
      `Now it is ${localNow} (${timeZone}). Last pass: ${last ? last.startedAt : "never"}. Reading budget: ${memoryPassReadBudget} characters. New notes this pass: at most ${maxNewNotesPerPass}.`,
      editable.length > 0
        ? `Notes you may change (id · source · layer · topic · updated · checked · from conversations | text):\n${editable.map(noteLine).join("\n")}`
        : "There are no notes you may change yet.",
      manual.length > 0
        ? `Notes the person wrote by hand, read only:\n${manual.map((memory) => `- ${escapeText(memory.text)}`).join("\n")}`
        : "",
      `Core holds ${coreObserved} of your notes; the limit is ${maxCoreObserved}.`,
      conversations.length > 0
        ? `Conversations since the last pass:\n${conversations.map(conversationLine).join("\n")}`
        : "No conversation changed since the last pass.",
      undone.length > 0
        ? `Changes the person undid lately. Do not make them again:\n${undone.map((entry) => `- ${escapeText(entry.text)}`).join("\n")}`
        : "",
      `</memory_pass>`,
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  private async editable(ids: string[], allowPending: boolean): Promise<Memory[]> {
    const found = await this.options.memory.getMany([...new Set(ids)]);
    if (found.length !== new Set(ids).size) throw new MemoryChangeError("note_not_found");
    for (const memory of found) {
      if (memory.source === "manual" || memory.scope !== "everywhere") throw new MemoryChangeError("note_not_yours");
      if (!allowPending && memory.layer === "pending") throw new MemoryChangeError("accept_pending_first");
    }
    return ids.map((id) => found.find((memory) => memory.id === id)).filter((memory) => memory !== undefined);
  }

  private checkText(text: string): void {
    const sensitive = sensitiveReason(text);
    if (sensitive) throw new MemoryChangeError(`sensitive_${sensitive}`);
  }

  private async checkGrowth(passId: string, addedChars: number): Promise<void> {
    if ((this.added.get(passId) ?? 0) >= maxNewNotesPerPass) throw new MemoryChangeError("enough_new_notes_tonight");
    const active = (await this.options.memory.list()).filter(
      (memory) => memory.source === "agent" && memory.layer !== "pending",
    );
    if (active.length >= maxAgentNotes) throw new MemoryChangeError("notes_full_merge_or_remove_first");
    const chars = active.reduce((total, memory) => total + memory.text.length, 0);
    if (chars + addedChars > maxAgentNotesChars) throw new MemoryChangeError("notes_full_merge_or_remove_first");
  }

  private async checkCore(layer: Memory["layer"], source: Memory["source"], except: string[]): Promise<void> {
    if (layer !== "core" || source !== "agent") return;
    const core = (await this.options.memory.list()).filter(
      (memory) => memory.source === "agent" && memory.layer === "core" && !except.includes(memory.id),
    );
    if (core.length >= maxCoreObserved) throw new MemoryChangeError("core_full_move_one_out_first");
  }

  private async readableEvidence(ids: string[]): Promise<string[]> {
    const passes = await this.passes();
    const kept: string[] = [];
    for (const id of ids)
      if (await this.readable(await this.options.repository.getConversation(id), passes)) kept.push(id);
    if (kept.length === 0) throw new MemoryChangeError("evidence_not_found");
    return kept;
  }

  async apply(passId: string, change: MemoryChangeInput): Promise<{ before: Memory[]; after: Memory[] } | null> {
    const now = this.iso(this.options.now());
    const memory = this.options.memory;
    switch (change.op) {
      case "confirm": {
        for (const note of await this.editable(change.ids, true))
          if (note.layer !== "pending") await memory.write({ ...note, checkedAt: now });
        return null;
      }
      case "accept": {
        const [note] = await this.editable([change.id], true);
        if (!note || note.layer !== "pending") throw new MemoryChangeError("not_pending");
        const text = change.text ?? note.text;
        this.checkText(text);
        await this.checkGrowth(passId, text.length);
        await this.checkCore(change.layer, note.source, [note.id]);
        const next: Memory = {
          ...note,
          text,
          topic: change.topic ?? note.topic,
          layer: change.layer,
          checkedAt: now,
          updatedAt: now,
        };
        await memory.write(next);
        this.added.set(passId, (this.added.get(passId) ?? 0) + 1);
        return { before: [note], after: [next] };
      }
      case "add": {
        this.checkText(change.text);
        await this.checkGrowth(passId, change.text.length);
        await this.checkCore(change.layer, "agent", []);
        const known = (await memory.list()).some(
          (note) => note.scope === "everywhere" && note.text.toLowerCase() === change.text.toLowerCase(),
        );
        if (known) throw new MemoryChangeError("already_noted");
        const evidence = await this.readableEvidence(change.evidence);
        const created = await memory.create({
          text: change.text,
          scope: "everywhere",
          projectId: null,
          source: "agent",
          conversationId: evidence[0] ?? null,
          topic: change.topic,
          layer: change.layer,
          evidence,
        });
        const next: Memory = { ...created, checkedAt: now };
        await memory.write(next);
        this.added.set(passId, (this.added.get(passId) ?? 0) + 1);
        return { before: [], after: [next] };
      }
      case "correct": {
        const [note] = await this.editable([change.id], false);
        if (!note) throw new MemoryChangeError("note_not_found");
        this.checkText(change.text);
        const next: Memory = {
          ...note,
          source: "agent",
          text: change.text,
          topic: change.topic ?? note.topic,
          checkedAt: now,
          updatedAt: now,
        };
        await memory.write(next);
        return { before: [note], after: [next] };
      }
      case "merge": {
        if (new Set(change.ids).size !== change.ids.length) throw new MemoryChangeError("same_note_twice");
        const notes = await this.editable(change.ids, true);
        this.checkText(change.text);
        const [kept, ...rest] = notes;
        if (!kept) throw new MemoryChangeError("note_not_found");
        const layer = notes.some((note) => note.layer === "core") ? "core" : "index";
        const source = notes.every((note) => note.source === "chat") ? "chat" : "agent";
        await this.checkCore(
          layer,
          source,
          notes.map((note) => note.id),
        );
        const evidence = [...new Set(notes.flatMap((note) => note.evidence))].slice(0, maxMemoryEvidence);
        const next: Memory = {
          ...kept,
          text: change.text,
          topic: change.topic,
          layer,
          source,
          evidence,
          checkedAt: now,
          updatedAt: now,
        };
        await memory.write(next);
        for (const note of rest) await memory.remove(note.id);
        return { before: notes, after: [next] };
      }
      case "remove": {
        const [note] = await this.editable([change.id], true);
        if (!note) throw new MemoryChangeError("note_not_found");
        await memory.remove(note.id);
        return { before: [note], after: [] };
      }
      case "move": {
        const [note] = await this.editable([change.id], false);
        if (!note) throw new MemoryChangeError("note_not_found");
        await this.checkCore(change.layer, note.source, [note.id]);
        const next: Memory = {
          ...note,
          layer: change.layer,
          topic: change.topic ?? note.topic,
          checkedAt: now,
          updatedAt: now,
        };
        await memory.write(next);
        return { before: [note], after: [next] };
      }
    }
  }

  async revise(passId: string, changes: MemoryChangeInput[]): Promise<string[]> {
    if (!(await this.enabled())) throw new MemoryChangeError("memory_off");
    const home = await this.options.homeConversationId();
    if (!home) throw new MemoryChangeError("agent_off");
    const locale = await this.options.locale();
    const results: string[] = [];
    for (const [index, change] of changes.entries()) {
      try {
        const applied = await this.apply(passId, change);
        if (applied && change.op !== "confirm") {
          const now = this.iso(this.options.now());
          const done = await this.options.store.addDone({
            subjectId: null,
            conversationId: home,
            kind: "memory",
            text: translate(locale, "personalAgent.memoryDone", { text: change.summary }),
            now,
          });
          await this.options.store.addMemoryChange({
            doneId: done.id,
            passConversationId: passId,
            before: applied.before,
            after: applied.after,
            now,
          });
          this.made.set(passId, (this.made.get(passId) ?? 0) + 1);
        }
        results.push(`${index + 1}. ${change.op}: done`);
      } catch (error) {
        if (!(error instanceof MemoryChangeError)) throw error;
        results.push(`${index + 1}. ${change.op}: refused, ${error.code}`);
      }
    }
    return results;
  }

  async undo(done: AgentDone): Promise<void> {
    const change = await this.options.store.memoryChange(done.id);
    if (!change) return;
    const { memory } = this.options;
    const current = new Map(
      (await memory.getMany([...change.after, ...change.before].map((note) => note.id))).map((note) => [note.id, note]),
    );
    const afterIds = new Set(change.after.map((note) => note.id));
    const changedSince =
      change.after.some((note) => !sameNote(current.get(note.id), note)) ||
      change.before.some((note) => !afterIds.has(note.id) && current.has(note.id));
    if (changedSince) throw new MemoryChangeError("note_changed_since");
    const kept = new Set(change.before.map((note) => note.id));
    for (const note of change.after) if (!kept.has(note.id)) await memory.remove(note.id);
    for (const note of change.before) await memory.write(note);
  }
}

function sameNote(current: Memory | undefined, snapshot: Memory): boolean {
  if (!current) return false;
  return (
    current.text === snapshot.text &&
    current.scope === snapshot.scope &&
    current.projectId === snapshot.projectId &&
    current.source === snapshot.source &&
    current.topic === snapshot.topic &&
    current.layer === snapshot.layer &&
    current.updatedAt === snapshot.updatedAt
  );
}
