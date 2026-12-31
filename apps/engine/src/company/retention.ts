import { rm } from "node:fs/promises";
import { and, inArray, isNotNull, lt, notInArray } from "drizzle-orm";
import type { CompanyPoliciesSource } from "../approvals/service.ts";
import type { Database } from "../db/client.ts";
import { conversations, files, messageVersions, messages } from "../db/schema.ts";

const dayMs = 24 * 60 * 60 * 1000;

export type RetentionOutcome = { messages: number; conversations: number; files: number };

export class CompanyRetention {
  private readonly db: Database;
  private readonly policies: CompanyPoliciesSource;
  private readonly now: () => number;
  private readonly intervalMs: number;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<RetentionOutcome | null> | null = null;

  constructor(options: { db: Database; policies: CompanyPoliciesSource; now?: () => number; intervalMs?: number }) {
    this.db = options.db;
    this.policies = options.policies;
    this.now = options.now ?? Date.now;
    this.intervalMs = options.intervalMs ?? 60 * 60 * 1000;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.purge(), this.intervalMs);
    this.timer.unref();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  purge(): Promise<RetentionOutcome | null> {
    this.running ??= this.run()
      .catch(() => null)
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private async run(): Promise<RetentionOutcome | null> {
    const days = (await this.policies())?.privacy.chatRetentionDays ?? null;
    if (days === null) return null;
    const cutoff = new Date(this.now() - days * dayMs).toISOString();
    const removedMessages = await this.db
      .delete(messages)
      .where(lt(messages.createdAt, cutoff))
      .returning({ id: messages.id });
    await this.db.delete(messageVersions).where(lt(messageVersions.createdAt, cutoff));
    const stillUsed = this.db.selectDistinct({ id: messages.conversationId }).from(messages);
    const emptied = await this.db
      .delete(conversations)
      .where(and(lt(conversations.updatedAt, cutoff), notInArray(conversations.id, stillUsed)))
      .returning({ id: conversations.id });
    const oldFiles = await this.db
      .select({ id: files.id, storagePath: files.storagePath })
      .from(files)
      .where(and(isNotNull(files.conversationId), lt(files.createdAt, cutoff)));
    for (const file of oldFiles) await rm(file.storagePath, { force: true });
    if (oldFiles.length > 0) {
      await this.db.delete(files).where(
        inArray(
          files.id,
          oldFiles.map((file) => file.id),
        ),
      );
    }
    return { messages: removedMessages.length, conversations: emptied.length, files: oldFiles.length };
  }
}
