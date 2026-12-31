import { eq } from "drizzle-orm";
import { z } from "zod";
import { SlackPlace, TurnFile } from "@polen/shared";
import type { Database } from "../../db/client.ts";
import { slackThreads, slackTurns } from "./schema.ts";

export type SlackThread = { threadKey: string; conversationId: string; place: SlackPlace };

export type SlackTurn = {
  requestId: string;
  threadKey: string;
  conversationId: string;
  assistantMessageId: string | null;
  errorCode: string | null;
};

export class SlackStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async thread(threadKey: string): Promise<SlackThread | null> {
    const [row] = await this.db.select().from(slackThreads).where(eq(slackThreads.threadKey, threadKey)).limit(1);
    return row
      ? { threadKey: row.threadKey, conversationId: row.conversationId, place: SlackPlace.parse(row.place) }
      : null;
  }

  async threadOfConversation(conversationId: string): Promise<SlackThread | null> {
    const [row] = await this.db
      .select()
      .from(slackThreads)
      .where(eq(slackThreads.conversationId, conversationId))
      .limit(1);
    return row
      ? { threadKey: row.threadKey, conversationId: row.conversationId, place: SlackPlace.parse(row.place) }
      : null;
  }

  async insertThread(thread: SlackThread, createdAt: string): Promise<void> {
    await this.db
      .insert(slackThreads)
      .values({ ...thread, createdAt })
      .onConflictDoNothing();
  }

  async replaceThread(thread: SlackThread): Promise<void> {
    await this.db
      .update(slackThreads)
      .set({ conversationId: thread.conversationId, place: thread.place })
      .where(eq(slackThreads.threadKey, thread.threadKey));
  }

  async turn(requestId: string): Promise<SlackTurn | null> {
    const [row] = await this.db.select().from(slackTurns).where(eq(slackTurns.requestId, requestId)).limit(1);
    return row
      ? {
          requestId: row.requestId,
          threadKey: row.threadKey,
          conversationId: row.conversationId,
          assistantMessageId: row.assistantMessageId,
          errorCode: row.errorCode,
        }
      : null;
  }

  async reserveTurn(turn: SlackTurn, createdAt: string): Promise<boolean> {
    const inserted = await this.db
      .insert(slackTurns)
      .values({ ...turn, createdAt })
      .onConflictDoNothing()
      .returning({ requestId: slackTurns.requestId });
    return inserted.length > 0;
  }

  async removeTurn(requestId: string): Promise<void> {
    await this.db.delete(slackTurns).where(eq(slackTurns.requestId, requestId));
  }

  async outputFiles(requestId: string): Promise<{ startedAt: string; files: TurnFile[] | null } | null> {
    const [row] = await this.db
      .select({ createdAt: slackTurns.createdAt, outputFiles: slackTurns.outputFiles })
      .from(slackTurns)
      .where(eq(slackTurns.requestId, requestId))
      .limit(1);
    if (!row) return null;
    const parsed = row.outputFiles ? z.array(TurnFile).safeParse(JSON.parse(row.outputFiles)) : null;
    return { startedAt: row.createdAt, files: parsed?.success ? parsed.data : null };
  }

  async saveOutputFiles(requestId: string, files: readonly TurnFile[]): Promise<void> {
    await this.db
      .update(slackTurns)
      .set({ outputFiles: JSON.stringify(files) })
      .where(eq(slackTurns.requestId, requestId));
  }

  async finishStart(
    requestId: string,
    result: { assistantMessageId: string | null; errorCode: string | null },
  ): Promise<void> {
    await this.db.update(slackTurns).set(result).where(eq(slackTurns.requestId, requestId));
  }
}
