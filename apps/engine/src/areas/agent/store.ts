import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, or } from "drizzle-orm";
import {
  AgentDoneKind,
  AgentPerson,
  Memory,
  AgentSource,
  AgentSubjectIcon,
  AgentSubjectState,
  AgentThemeDraft,
  type AgentBubbleReaction,
  type AgentDone,
  type AgentNote,
  type AgentSubject,
  type AgentSuggestion,
  type AgentSuggestionDraft,
  type AgentTheme,
  type AgentThemeProposal,
} from "@polen/shared";
import { z } from "zod";
import type { Database } from "../../db/client.ts";
import { newId } from "../../ids.ts";
import {
  agentApprovalSubjects,
  agentDone,
  agentMemoryChanges,
  agentMemoryPasses,
  agentNotes,
  agentReactions,
  agentSubjects,
  agentSuggestions,
  agentThemeChanges,
  agentThemeProposals,
  agentThemes,
} from "./schema.ts";

type SubjectRow = typeof agentSubjects.$inferSelect;
type DoneRow = typeof agentDone.$inferSelect;

export type StoredSubject = Omit<AgentSubject, "waitingApprovals">;

type PlacedSuggestion = AgentSuggestionDraft & { position: number };

type SuggestionStatus = "open" | "started" | "dismissed" | "replaced";

export type SubjectPatch = Partial<{
  title: string;
  icon: AgentSubject["icon"];
  state: AgentSubject["state"];
  statusLine: string;
  sources: AgentSubject["sources"];
  people: AgentSubject["people"];
  themeId: string | null;
}>;

export type ThemePatch = Partial<Pick<AgentTheme, "name" | "emoji" | "instructions">>;

function parseList<T extends z.ZodType>(text: string, schema: T): z.infer<T>[] {
  try {
    const parsed = z.array(schema).safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function toSubject(row: SubjectRow): StoredSubject {
  const icon = AgentSubjectIcon.safeParse(row.icon);
  const state = AgentSubjectState.safeParse(row.state);
  return {
    id: row.id,
    conversationId: row.conversationId,
    title: row.title,
    icon: icon.success ? icon.data : "other",
    state: state.success ? state.data : "working",
    statusLine: row.statusLine,
    sources: parseList(row.sourcesJson, AgentSource),
    people: parseList(row.peopleJson, AgentPerson),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    doneAt: row.doneAt,
    themeId: row.themeId,
  };
}

function toSuggestion(row: typeof agentSuggestions.$inferSelect): AgentSuggestion {
  const { id, title, reason, subjectId, themeId, createdAt } = row;
  return { id, title, reason, subjectId, themeId, createdAt };
}

function toTheme({ removedAt: _removedAt, ...theme }: typeof agentThemes.$inferSelect): AgentTheme {
  return theme;
}

export type MemoryPass = typeof agentMemoryPasses.$inferSelect;

export type MemoryChange = { doneId: string; before: Memory[]; after: Memory[] };

function toDone(row: DoneRow): AgentDone {
  const kind = AgentDoneKind.safeParse(row.kind);
  return {
    id: row.id,
    subjectId: row.subjectId,
    conversationId: row.conversationId,
    kind: kind.success ? kind.data : "action",
    text: row.text,
    at: row.at,
    undoneAt: row.undoneAt,
  };
}

export class AgentStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async subjects(doneSince: string): Promise<StoredSubject[]> {
    const rows = await this.db
      .select()
      .from(agentSubjects)
      .where(or(isNull(agentSubjects.doneAt), gte(agentSubjects.doneAt, doneSince)))
      .orderBy(desc(agentSubjects.updatedAt));
    return rows.map(toSubject);
  }

  async subject(id: string): Promise<StoredSubject | null> {
    const [row] = await this.db.select().from(agentSubjects).where(eq(agentSubjects.id, id));
    return row ? toSubject(row) : null;
  }

  async knownSubjectIds(ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const wanted = [...new Set(ids)];
    const rows = await this.db
      .select({ id: agentSubjects.id })
      .from(agentSubjects)
      .where(inArray(agentSubjects.id, wanted));
    return new Set(rows.map((row) => row.id));
  }

  async subjectOfConversation(conversationId: string): Promise<StoredSubject | null> {
    const [row] = await this.db.select().from(agentSubjects).where(eq(agentSubjects.conversationId, conversationId));
    return row ? toSubject(row) : null;
  }

  async conversationIds(): Promise<string[]> {
    const rows = await this.db.select({ id: agentSubjects.conversationId }).from(agentSubjects);
    return rows.map((row) => row.id);
  }

  async createSubject(input: {
    conversationId: string;
    title: string;
    icon: AgentSubject["icon"];
    state: AgentSubject["state"];
    statusLine: string;
    sources: AgentSubject["sources"];
    people: AgentSubject["people"];
    themeId?: string | null;
    now: string;
  }): Promise<StoredSubject> {
    const row: SubjectRow = {
      id: newId("subj"),
      conversationId: input.conversationId,
      title: input.title,
      icon: input.icon,
      state: input.state,
      statusLine: input.statusLine,
      sourcesJson: JSON.stringify(input.sources),
      peopleJson: JSON.stringify(input.people),
      createdAt: input.now,
      updatedAt: input.now,
      doneAt: input.state === "done" ? input.now : null,
      themeId: input.themeId ?? null,
    };
    await this.db.insert(agentSubjects).values(row);
    return toSubject(row);
  }

  async updateSubject(id: string, patch: SubjectPatch, now: string): Promise<StoredSubject | null> {
    const current = await this.subject(id);
    if (!current) return null;
    const doneAt = patch.state === undefined ? current.doneAt : patch.state === "done" ? (current.doneAt ?? now) : null;
    await this.db
      .update(agentSubjects)
      .set({
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
        ...(patch.state !== undefined ? { state: patch.state } : {}),
        ...(patch.statusLine !== undefined ? { statusLine: patch.statusLine } : {}),
        ...(patch.sources !== undefined ? { sourcesJson: JSON.stringify(patch.sources) } : {}),
        ...(patch.people !== undefined ? { peopleJson: JSON.stringify(patch.people) } : {}),
        ...(patch.themeId !== undefined ? { themeId: patch.themeId } : {}),
        doneAt,
        updatedAt: now,
      })
      .where(eq(agentSubjects.id, id));
    return this.subject(id);
  }

  async fileSubjects(subjectIds: string[], themeId: string): Promise<void> {
    if (subjectIds.length === 0) return;
    await this.db.update(agentSubjects).set({ themeId }).where(inArray(agentSubjects.id, subjectIds));
  }

  async themes(): Promise<AgentTheme[]> {
    const rows = await this.db
      .select()
      .from(agentThemes)
      .where(isNull(agentThemes.removedAt))
      .orderBy(asc(agentThemes.position), asc(agentThemes.createdAt));
    return rows.map(toTheme);
  }

  async theme(id: string): Promise<AgentTheme | null> {
    const [row] = await this.db
      .select()
      .from(agentThemes)
      .where(and(eq(agentThemes.id, id), isNull(agentThemes.removedAt)));
    return row ? toTheme(row) : null;
  }

  async themeOfConversation(conversationId: string): Promise<AgentTheme | null> {
    const [row] = await this.db
      .select()
      .from(agentThemes)
      .where(and(eq(agentThemes.conversationId, conversationId), isNull(agentThemes.removedAt)));
    return row ? toTheme(row) : null;
  }

  async themeIdOfConversation(conversationId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ id: agentThemes.id })
      .from(agentThemes)
      .where(eq(agentThemes.conversationId, conversationId));
    return row?.id ?? null;
  }

  async themeConversationIds(): Promise<string[]> {
    const rows = await this.db.select({ id: agentThemes.conversationId }).from(agentThemes);
    return rows.map((row) => row.id);
  }

  async createTheme(input: {
    conversationId: string;
    name: string;
    emoji: string;
    instructions: string;
    now: string;
  }): Promise<AgentTheme> {
    const last = (await this.themes()).at(-1);
    const theme: AgentTheme = {
      id: newId("theme"),
      conversationId: input.conversationId,
      name: input.name,
      emoji: input.emoji,
      instructions: input.instructions,
      position: last ? last.position + 1 : 0,
      createdAt: input.now,
      updatedAt: input.now,
    };
    await this.db.insert(agentThemes).values({ ...theme, removedAt: null });
    return theme;
  }

  async updateTheme(id: string, patch: ThemePatch, now: string): Promise<AgentTheme | null> {
    if (!(await this.theme(id))) return null;
    await this.db
      .update(agentThemes)
      .set({ ...patch, updatedAt: now })
      .where(eq(agentThemes.id, id));
    return this.theme(id);
  }

  async addThemeChange(doneId: string, before: AgentTheme): Promise<void> {
    await this.db.insert(agentThemeChanges).values({
      doneId,
      themeId: before.id,
      name: before.name,
      emoji: before.emoji,
      instructions: before.instructions,
    });
  }

  async themeChange(doneId: string): Promise<typeof agentThemeChanges.$inferSelect | null> {
    const [row] = await this.db.select().from(agentThemeChanges).where(eq(agentThemeChanges.doneId, doneId));
    return row ?? null;
  }

  async setThemeRemoved(id: string, removedAt: string | null): Promise<boolean> {
    const changed = await this.db
      .update(agentThemes)
      .set({ removedAt })
      .where(eq(agentThemes.id, id))
      .returning({ id: agentThemes.id });
    return changed.length > 0;
  }

  async openThemeProposal(): Promise<AgentThemeProposal | null> {
    const [row] = await this.db
      .select()
      .from(agentThemeProposals)
      .where(eq(agentThemeProposals.status, "open"))
      .orderBy(desc(agentThemeProposals.createdAt))
      .limit(1);
    if (!row) return null;
    return {
      id: row.id,
      conversationId: row.conversationId,
      themes: parseList(row.themesJson, AgentThemeDraft),
      createdAt: row.createdAt,
    };
  }

  async hasProposedThemes(): Promise<boolean> {
    const rows = await this.db.select({ id: agentThemeProposals.id }).from(agentThemeProposals).limit(1);
    return rows.length > 0;
  }

  async proposeThemes(conversationId: string, themes: AgentThemeDraft[], now: string): Promise<void> {
    await this.db
      .update(agentThemeProposals)
      .set({ status: "replaced", answeredAt: now })
      .where(eq(agentThemeProposals.status, "open"));
    await this.db.insert(agentThemeProposals).values({
      id: newId("themes"),
      conversationId,
      themesJson: JSON.stringify(themes),
      status: "open",
      createdAt: now,
      answeredAt: null,
    });
  }

  async reopenThemeProposal(id: string): Promise<void> {
    await this.db
      .update(agentThemeProposals)
      .set({ status: "open", answeredAt: null })
      .where(eq(agentThemeProposals.id, id));
  }

  async answerThemeProposal(id: string, status: "accepted" | "declined", now: string): Promise<boolean> {
    const changed = await this.db
      .update(agentThemeProposals)
      .set({ status, answeredAt: now })
      .where(and(eq(agentThemeProposals.id, id), eq(agentThemeProposals.status, "open")))
      .returning({ id: agentThemeProposals.id });
    return changed.length > 0;
  }

  async openSuggestions(): Promise<AgentSuggestion[]> {
    const rows = await this.db
      .select()
      .from(agentSuggestions)
      .where(eq(agentSuggestions.status, "open"))
      .orderBy(asc(agentSuggestions.position), asc(agentSuggestions.createdAt));
    return rows.map(toSuggestion);
  }

  async openSuggestion(id: string): Promise<AgentSuggestion | null> {
    const [row] = await this.db
      .select()
      .from(agentSuggestions)
      .where(and(eq(agentSuggestions.id, id), eq(agentSuggestions.status, "open")));
    return row ? toSuggestion(row) : null;
  }

  async dismissedSuggestionTitles(limit = -1): Promise<string[]> {
    const rows = await this.db
      .select({ title: agentSuggestions.title })
      .from(agentSuggestions)
      .where(eq(agentSuggestions.status, "dismissed"))
      .orderBy(desc(agentSuggestions.answeredAt))
      .limit(limit);
    return rows.map((row) => row.title);
  }

  async addSuggestion(conversationId: string, draft: PlacedSuggestion, now: string): Promise<void> {
    await this.db.insert(agentSuggestions).values({
      ...draft,
      id: newId("suggestion"),
      conversationId,
      status: "open",
      createdAt: now,
      answeredAt: null,
    });
  }

  async updateSuggestion(id: string, patch: PlacedSuggestion): Promise<void> {
    await this.db.update(agentSuggestions).set(patch).where(eq(agentSuggestions.id, id));
  }

  async moveSuggestion(id: string, from: SuggestionStatus, to: SuggestionStatus, now: string): Promise<boolean> {
    const moved = await this.db
      .update(agentSuggestions)
      .set({ status: to, answeredAt: to === "open" ? null : now })
      .where(and(eq(agentSuggestions.id, id), eq(agentSuggestions.status, from)))
      .returning({ id: agentSuggestions.id });
    return moved.length > 0;
  }

  async reactions(conversationId: string): Promise<AgentBubbleReaction[]> {
    return this.db
      .select({
        messageId: agentReactions.messageId,
        bubbleId: agentReactions.bubbleId,
        emoji: agentReactions.emoji,
        at: agentReactions.at,
      })
      .from(agentReactions)
      .where(eq(agentReactions.conversationId, conversationId))
      .orderBy(asc(agentReactions.at));
  }

  async react(conversationId: string, reaction: AgentBubbleReaction): Promise<void> {
    const { emoji, at } = reaction;
    await this.db
      .insert(agentReactions)
      .values({ ...reaction, conversationId })
      .onConflictDoUpdate({ target: [agentReactions.messageId, agentReactions.bubbleId], set: { emoji, at } });
  }

  async unreact(messageId: string, bubbleId: string): Promise<void> {
    await this.db
      .delete(agentReactions)
      .where(and(eq(agentReactions.messageId, messageId), eq(agentReactions.bubbleId, bubbleId)));
  }

  async addNote(subjectId: string, text: string, now: string): Promise<AgentNote> {
    const note: AgentNote = { id: newId("note"), subjectId, text, at: now };
    await this.db.insert(agentNotes).values(note);
    return note;
  }

  async rewriteNote(id: string, text: string): Promise<void> {
    await this.db.update(agentNotes).set({ text }).where(eq(agentNotes.id, id));
  }

  async notes(subjectId: string): Promise<AgentNote[]> {
    return this.db.select().from(agentNotes).where(eq(agentNotes.subjectId, subjectId)).orderBy(asc(agentNotes.at));
  }

  async addDone(input: {
    subjectId: string | null;
    conversationId: string;
    text: string;
    now: string;
    kind?: AgentDone["kind"];
  }) {
    const row: DoneRow = {
      id: newId("done"),
      subjectId: input.subjectId,
      conversationId: input.conversationId,
      kind: input.kind ?? "action",
      text: input.text,
      at: input.now,
      undoneAt: null,
    };
    await this.db.insert(agentDone).values(row);
    return toDone(row);
  }

  async doneSince(since: string): Promise<AgentDone[]> {
    const rows = await this.db.select().from(agentDone).where(gte(agentDone.at, since)).orderBy(asc(agentDone.at));
    return rows.map(toDone);
  }

  async markUndone(id: string, now: string): Promise<AgentDone | null> {
    await this.db
      .update(agentDone)
      .set({ undoneAt: now })
      .where(and(eq(agentDone.id, id), isNull(agentDone.undoneAt)));
    const [row] = await this.db.select().from(agentDone).where(eq(agentDone.id, id));
    return row ? toDone(row) : null;
  }

  async done(id: string): Promise<AgentDone | null> {
    const [row] = await this.db.select().from(agentDone).where(eq(agentDone.id, id));
    return row ? toDone(row) : null;
  }

  async memoryDoneSince(since: string): Promise<AgentDone[]> {
    const rows = await this.db
      .select()
      .from(agentDone)
      .where(and(eq(agentDone.kind, "memory"), gte(agentDone.at, since)))
      .orderBy(asc(agentDone.at));
    return rows.map(toDone);
  }

  async startMemoryPass(conversationId: string, now: string): Promise<void> {
    await this.db
      .insert(agentMemoryPasses)
      .values({ conversationId, startedAt: now, finishedAt: null, status: "running", changes: 0 })
      .onConflictDoNothing();
  }

  async finishMemoryPass(conversationId: string, status: string, changes: number, now: string): Promise<void> {
    await this.db
      .update(agentMemoryPasses)
      .set({ status, changes, finishedAt: now })
      .where(eq(agentMemoryPasses.conversationId, conversationId));
  }

  async memoryPass(conversationId: string): Promise<MemoryPass | null> {
    const [row] = await this.db
      .select()
      .from(agentMemoryPasses)
      .where(eq(agentMemoryPasses.conversationId, conversationId));
    return row ?? null;
  }

  async memoryPassConversationIds(): Promise<string[]> {
    const rows = await this.db.select({ id: agentMemoryPasses.conversationId }).from(agentMemoryPasses);
    return rows.map((row) => row.id);
  }

  async lastFinishedMemoryPass(): Promise<MemoryPass | null> {
    const [row] = await this.db
      .select()
      .from(agentMemoryPasses)
      .where(and(isNotNull(agentMemoryPasses.finishedAt), eq(agentMemoryPasses.status, "done")))
      .orderBy(desc(agentMemoryPasses.startedAt))
      .limit(1);
    return row ?? null;
  }

  async addMemoryChange(input: {
    doneId: string;
    passConversationId: string;
    before: Memory[];
    after: Memory[];
    now: string;
  }): Promise<void> {
    await this.db.insert(agentMemoryChanges).values({
      doneId: input.doneId,
      passConversationId: input.passConversationId,
      beforeJson: JSON.stringify(input.before),
      afterJson: JSON.stringify(input.after),
      at: input.now,
    });
  }

  async memoryChange(doneId: string): Promise<MemoryChange | null> {
    const [row] = await this.db.select().from(agentMemoryChanges).where(eq(agentMemoryChanges.doneId, doneId));
    if (!row) return null;
    return {
      doneId: row.doneId,
      before: parseList(row.beforeJson, Memory),
      after: parseList(row.afterJson, Memory),
    };
  }

  async linkApproval(approvalId: string, subjectId: string, now: string): Promise<void> {
    await this.db.insert(agentApprovalSubjects).values({ approvalId, subjectId, createdAt: now }).onConflictDoNothing();
  }

  async subjectsOfApprovals(approvalIds: string[]): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (approvalIds.length === 0) return result;
    const rows = await this.db
      .select()
      .from(agentApprovalSubjects)
      .where(inArray(agentApprovalSubjects.approvalId, approvalIds));
    for (const row of rows) result.set(row.approvalId, row.subjectId);
    return result;
  }
}
