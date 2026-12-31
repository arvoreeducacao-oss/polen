import { setTimeout as sleep } from "node:timers/promises";
import { and, eq, gt, inArray, isNull, like, notExists, or, sql, type SQL } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { ArtifactKind, editableFileIds } from "@polen/shared";
import type { Database } from "../../db/client.ts";
import { conversations, files, messages } from "../../db/schema.ts";
import { attachmentReferences } from "../../files/library.ts";
import type { FileService } from "../../files/service.ts";
import { nowIso } from "../../ids.ts";
import { syncRecords } from "../sync/schema.ts";
import {
  workArtifactDrafts,
  workArtifacts,
  workArtifactVersions,
  workProjectFiles,
  workProjects,
} from "../work/schema.ts";
import type { DriveClient } from "./client.ts";
import type { DriveLinks } from "./links.ts";
import type { DriveSaver, SaveResult } from "./save.ts";
import { driveAutoSaves, driveBackfill, driveLinks } from "./schema.ts";

export type AutoSaveKind = "artifact" | "file";

type LinkState = "open" | "deleted" | "anonymous";

type Verdict = { save: true } | { save: false; skip: string | null };

type Queued = { kind: AutoSaveKind; id: string; createdAt: string; verdict: Verdict };

type Scope = "due" | "all";

type Outcome = "saved" | "skipped" | "failed";

const permanentErrors: ReadonlySet<string> = new Set(["invalid", "not_found", "not_saveable"]);
const maxConsecutiveFailures = 3;
const firstRetryDelayMs = 60_000;
const maxRetryDelayMs = 6 * 60 * 60 * 1000;
const lookupChunk = 200;
const looseUploadMinAgeMs = 24 * 60 * 60 * 1000;
const mentionChunk = 50;

const save: Verdict = { save: true };
const wait: Verdict = { save: false, skip: null };
const skipBecause = (reason: string): Verdict => ({ save: false, skip: reason });

function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += size) result.push(items.slice(start, start + size));
  return result;
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function chatState(chat: { id: string | null; incognito: boolean | null; deletedAt: string | null }): LinkState {
  if (!chat.id || chat.incognito !== false) return "anonymous";
  return chat.deletedAt ? "deleted" : "open";
}

function artifactVerdict(row: {
  conversationId: string | null;
  chatId: string | null;
  incognito: boolean | null;
  chatDeletedAt: string | null;
}): Verdict {
  if (!row.conversationId) return save;
  const state = chatState({ id: row.chatId, incognito: row.incognito, deletedAt: row.chatDeletedAt });
  return state === "open" ? save : skipBecause(state);
}

function fileVerdict(states: readonly LinkState[], loose: boolean): Verdict {
  if (states.includes("anonymous")) return skipBecause("anonymous");
  if (states.includes("open")) return save;
  return states.length === 0 && loose ? save : wait;
}

function failureReason(result: Extract<SaveResult, { ok: false }> | null): { reason: string; permanent: boolean } {
  if (!result) return { reason: "failed", permanent: false };
  if (result.status === 413) return { reason: "too_large", permanent: true };
  return { reason: result.error, permanent: permanentErrors.has(result.error) };
}

export class DriveAutoSave {
  private readonly db: Database;
  private readonly client: DriveClient;
  private readonly saver: DriveSaver;
  private readonly links: DriveLinks;
  private readonly files: FileService;
  private readonly delayMs: number;
  private readonly startDelayMs: number;
  private readonly pauseMs: number;
  private readonly now: () => number;
  private readonly unsubscribe: (() => void)[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private nextScope: Scope = "due";
  private nextFromReconnect = false;
  private retryWhenDriveAnswers = false;
  private closed = true;

  constructor(deps: {
    db: Database;
    client: DriveClient;
    saver: DriveSaver;
    links: DriveLinks;
    files: FileService;
    delayMs?: number;
    startDelayMs?: number;
    pauseMs?: number;
    now?: () => number;
  }) {
    this.db = deps.db;
    this.client = deps.client;
    this.saver = deps.saver;
    this.links = deps.links;
    this.files = deps.files;
    this.delayMs = deps.delayMs ?? 1_500;
    this.startDelayMs = deps.startDelayMs ?? 5_000;
    this.pauseMs = deps.pauseMs ?? 250;
    this.now = deps.now ?? Date.now;
  }

  async start(): Promise<void> {
    if (!this.closed) return;
    this.closed = false;
    this.unsubscribe.push(
      this.files.onSaved(() => this.nudge()),
      this.client.onAnswer(() => {
        if (!this.retryWhenDriveAnswers) return;
        this.retryWhenDriveAnswers = false;
        this.schedule(this.delayMs, "all", true);
      }),
    );
    if (!(await this.backfillFinished()) || (await this.hasRetries())) this.schedule(this.startDelayMs, "all");
  }

  stop(): void {
    this.closed = true;
    for (const stopListening of this.unsubscribe.splice(0)) stopListening();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  pending(): boolean {
    return this.timer !== null || this.running !== null;
  }

  nudge(): void {
    this.schedule(this.delayMs, "due");
  }

  async skip(kind: AutoSaveKind, id: string, reason: string): Promise<void> {
    await this.record(kind, id, { skipped: true, reason, attempts: 0, retryAt: null });
  }

  async backfillFinished(): Promise<boolean> {
    return Boolean((await this.backfill())?.looseUploadsAt);
  }

  async flush(): Promise<void> {
    const pending = this.timer !== null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (pending) await this.run();
    await this.running;
  }

  private schedule(delayMs: number, scope: Scope, fromReconnect = false): void {
    if (this.closed) return;
    if (scope === "all") this.nextScope = "all";
    if (fromReconnect) this.nextFromReconnect = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, delayMs);
  }

  private run(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    const running = this.passes().finally(() => {
      if (this.running === running) this.running = null;
    });
    this.running = running;
    return running;
  }

  private async passes(): Promise<void> {
    do {
      this.again = false;
      const scope = this.nextScope;
      const fromReconnect = this.nextFromReconnect;
      this.nextScope = "due";
      this.nextFromReconnect = false;
      await this.pass(scope, fromReconnect).catch(() => undefined);
    } while (this.again && !this.closed);
  }

  private async pass(scope: Scope, fromReconnect: boolean): Promise<void> {
    if (!this.client.connected()) {
      if (!fromReconnect) this.retryWhenDriveAnswers = true;
      return;
    }
    let failedInARow = 0;
    let failed = false;
    for (const item of await this.queue(scope)) {
      if (this.closed) return;
      if (!item.verdict.save) {
        if (item.verdict.skip) await this.skip(item.kind, item.id, item.verdict.skip);
        continue;
      }
      const outcome = await this.saveOne(item.kind, item.id);
      if (outcome === "failed") {
        failed = true;
        failedInARow += 1;
        if (failedInARow < maxConsecutiveFailures) continue;
        if (!fromReconnect) this.retryWhenDriveAnswers = true;
        return;
      }
      failedInARow = 0;
      if (outcome === "saved" && this.pauseMs > 0) await sleep(this.pauseMs);
    }
    if (!failed && !this.closed && !(await this.hasRetries())) await this.finishBackfill();
  }

  private async saveOne(kind: AutoSaveKind, id: string): Promise<Outcome> {
    if ((await this.links.get(kind, id)) || (await this.isSkipped(kind, id))) {
      await this.clearRetry(kind, id);
      return "skipped";
    }
    const result = await this.saver.save({ kind, id, parentId: null, includeAttachments: true }).catch(() => null);
    if (result?.ok) {
      await this.clearRetry(kind, id);
      return "saved";
    }
    const failure = failureReason(result);
    if (failure.permanent) {
      await this.skip(kind, id, failure.reason);
      return "skipped";
    }
    await this.retryLater(kind, id, failure.reason);
    return "failed";
  }

  private async queue(scope: Scope): Promise<Queued[]> {
    const now = new Date(this.now()).toISOString();
    const artifactRows = await this.db
      .select({
        id: workArtifacts.id,
        createdAt: workArtifacts.createdAt,
        conversationId: workArtifacts.conversationId,
        chatId: conversations.id,
        incognito: conversations.incognito,
        chatDeletedAt: conversations.deletedAt,
      })
      .from(workArtifacts)
      .leftJoin(conversations, eq(conversations.id, workArtifacts.conversationId))
      .where(and(isNull(workArtifacts.deletedAt), this.notInDriveYet("artifact", workArtifacts.id, scope, now)));
    const fileRows = await this.db
      .select({ id: files.id, createdAt: files.createdAt, origin: files.origin })
      .from(files)
      .where(this.notInDriveYet("file", files.id, scope, now));
    const fileVerdicts = await this.fileVerdicts(fileRows, await this.looseUploadsBefore());
    const queued: Queued[] = [
      ...artifactRows.map((row) => ({
        kind: "artifact" as const,
        id: row.id,
        createdAt: row.createdAt,
        verdict: artifactVerdict(row),
      })),
      ...fileRows.map((row) => ({
        kind: "file" as const,
        id: row.id,
        createdAt: row.createdAt,
        verdict: fileVerdicts.get(row.id) ?? wait,
      })),
    ];
    return queued.sort(
      (left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
    );
  }

  private notInDriveYet(kind: AutoSaveKind, column: AnySQLiteColumn, scope: Scope, now: string): SQL | undefined {
    const settled = and(
      eq(driveAutoSaves.localKind, kind),
      eq(driveAutoSaves.localId, column),
      scope === "all"
        ? eq(driveAutoSaves.skipped, true)
        : or(eq(driveAutoSaves.skipped, true), gt(driveAutoSaves.retryAt, now)),
    );
    return and(
      notExists(
        this.db
          .select({ found: sql`1` })
          .from(driveLinks)
          .where(and(eq(driveLinks.localKind, kind), eq(driveLinks.localId, column))),
      ),
      notExists(
        this.db
          .select({ found: sql`1` })
          .from(driveAutoSaves)
          .where(settled),
      ),
      notExists(
        this.db
          .select({ found: sql`1` })
          .from(syncRecords)
          .where(and(eq(syncRecords.entity, kind), eq(syncRecords.entityId, column))),
      ),
    );
  }

  private async backfill(): Promise<{ looseUploadsAt: string | null } | undefined> {
    const [row] = await this.db
      .select({ looseUploadsAt: driveBackfill.looseUploadsAt })
      .from(driveBackfill)
      .where(eq(driveBackfill.id, 1));
    return row;
  }

  private async looseUploadsBefore(): Promise<string | null> {
    if ((await this.backfill())?.looseUploadsAt) return null;
    return new Date(this.now() - looseUploadMinAgeMs).toISOString();
  }

  private async fileVerdicts(
    rows: readonly { id: string; createdAt: string; origin: string }[],
    looseBefore: string | null,
  ): Promise<Map<string, Verdict>> {
    const verdicts = new Map<string, Verdict>();
    if (rows.length === 0) return verdicts;
    const states = await this.fileLinkStates(rows.map((row) => row.id));
    const saveable: string[] = [];
    for (const row of rows) {
      const loose = looseBefore !== null && row.origin === "uploaded" && row.createdAt < looseBefore;
      const verdict = fileVerdict(states.get(row.id) ?? [], loose);
      verdicts.set(row.id, verdict);
      if (verdict.save) saveable.push(row.id);
    }
    for (const id of await this.artifactFiles(saveable)) verdicts.set(id, skipBecause("artifact_file"));
    return verdicts;
  }

  private async fileLinkStates(ids: readonly string[]): Promise<Map<string, LinkState[]>> {
    const wanted = new Set(ids);
    const chatsOfFile = new Map<string, string[]>();
    const states = new Map<string, LinkState[]>();
    for (const chunk of chunks(ids, lookupChunk)) {
      const rows = await this.db
        .select({ id: files.id, conversationId: files.conversationId })
        .from(files)
        .where(inArray(files.id, chunk));
      for (const row of rows) if (row.conversationId) push(chatsOfFile, row.id, row.conversationId);
      const projectRows = await this.db
        .select({ fileId: workProjectFiles.fileId, projectId: workProjects.id, deletedAt: workProjects.deletedAt })
        .from(workProjectFiles)
        .leftJoin(workProjects, eq(workProjects.id, workProjectFiles.projectId))
        .where(inArray(workProjectFiles.fileId, chunk));
      for (const row of projectRows) push(states, row.fileId, row.projectId && !row.deletedAt ? "open" : "deleted");
    }
    const references = attachmentReferences(
      await this.db
        .select({ conversationId: messages.conversationId, role: messages.role, partsJson: messages.partsJson })
        .from(messages)
        .where(like(messages.partsJson, '%"attachment"%')),
    );
    for (const [fileId, found] of references) {
      if (!wanted.has(fileId)) continue;
      for (const reference of found) push(chatsOfFile, fileId, reference.conversationId);
    }
    const chatIds = [...new Set([...chatsOfFile.values()].flat())];
    const chats = new Map<string, LinkState>();
    for (const chunk of chunks(chatIds, lookupChunk)) {
      const rows = await this.db
        .select({ id: conversations.id, incognito: conversations.incognito, deletedAt: conversations.deletedAt })
        .from(conversations)
        .where(inArray(conversations.id, chunk));
      for (const row of rows) chats.set(row.id, chatState(row));
    }
    for (const [fileId, chatIdsOfFile] of chatsOfFile) {
      for (const chatId of chatIdsOfFile) push(states, fileId, chats.get(chatId) ?? "anonymous");
    }
    return states;
  }

  private async artifactFiles(ids: readonly string[]): Promise<Set<string>> {
    const owned = new Set<string>();
    for (const chunk of chunks(ids, mentionChunk)) {
      const wanted = new Set(chunk);
      const images = await this.db
        .selectDistinct({ fileId: workArtifactVersions.fileId })
        .from(workArtifactVersions)
        .where(inArray(workArtifactVersions.fileId, chunk));
      for (const row of images) if (row.fileId) owned.add(row.fileId);
      const versions = await this.db
        .select({ kind: workArtifacts.kind, content: workArtifactVersions.content })
        .from(workArtifactVersions)
        .innerJoin(workArtifacts, eq(workArtifacts.id, workArtifactVersions.artifactId))
        .where(or(...chunk.map((id) => sql`instr(${workArtifactVersions.content}, ${id}) > 0`)));
      const drafts = await this.db
        .select({ kind: workArtifacts.kind, content: workArtifactDrafts.content })
        .from(workArtifactDrafts)
        .innerJoin(workArtifacts, eq(workArtifacts.id, workArtifactDrafts.artifactId))
        .where(or(...chunk.map((id) => sql`instr(${workArtifactDrafts.content}, ${id}) > 0`)));
      for (const row of [...versions, ...drafts]) {
        const kind = ArtifactKind.safeParse(row.kind);
        if (!kind.success) continue;
        for (const fileId of editableFileIds(kind.data, row.content)) if (wanted.has(fileId)) owned.add(fileId);
      }
    }
    return owned;
  }

  private async isSkipped(kind: AutoSaveKind, id: string): Promise<boolean> {
    const [row] = await this.db
      .select({ skipped: driveAutoSaves.skipped })
      .from(driveAutoSaves)
      .where(and(eq(driveAutoSaves.localKind, kind), eq(driveAutoSaves.localId, id)));
    return row?.skipped ?? false;
  }

  private async hasRetries(): Promise<boolean> {
    const [row] = await this.db
      .select({ id: driveAutoSaves.localId })
      .from(driveAutoSaves)
      .where(eq(driveAutoSaves.skipped, false))
      .limit(1);
    return Boolean(row);
  }

  private async retryLater(kind: AutoSaveKind, id: string, reason: string): Promise<void> {
    const [row] = await this.db
      .select({ attempts: driveAutoSaves.attempts })
      .from(driveAutoSaves)
      .where(and(eq(driveAutoSaves.localKind, kind), eq(driveAutoSaves.localId, id)));
    const attempts = (row?.attempts ?? 0) + 1;
    const delayMs = Math.min(firstRetryDelayMs * 2 ** (attempts - 1), maxRetryDelayMs);
    await this.record(kind, id, {
      skipped: false,
      reason,
      attempts,
      retryAt: new Date(this.now() + delayMs).toISOString(),
    });
  }

  private async clearRetry(kind: AutoSaveKind, id: string): Promise<void> {
    await this.db
      .delete(driveAutoSaves)
      .where(
        and(eq(driveAutoSaves.localKind, kind), eq(driveAutoSaves.localId, id), eq(driveAutoSaves.skipped, false)),
      );
  }

  private async record(
    kind: AutoSaveKind,
    id: string,
    state: { skipped: boolean; reason: string; attempts: number; retryAt: string | null },
  ): Promise<void> {
    const values = { ...state, updatedAt: nowIso() };
    await this.db
      .insert(driveAutoSaves)
      .values({ localKind: kind, localId: id, ...values })
      .onConflictDoUpdate({ target: [driveAutoSaves.localKind, driveAutoSaves.localId], set: values });
  }

  private async finishBackfill(): Promise<void> {
    const finishedAt = nowIso();
    await this.db
      .insert(driveBackfill)
      .values({ id: 1, finishedAt, looseUploadsAt: finishedAt })
      .onConflictDoUpdate({ target: driveBackfill.id, set: { looseUploadsAt: finishedAt } });
  }
}
