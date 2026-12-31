import type { Database } from "../db/client.ts";
import { usageEvents } from "../db/schema.ts";
import { newId, nowIso } from "../ids.ts";

export type UsageEntry = {
  connectionId: string;
  modelId: string;
  purpose: "chat" | "title" | "route" | "research" | "code" | "voice" | "image" | "video" | "dictation";
  inputTokens: number;
  outputTokens: number;
  costMicros: number | null;
};

export class UsageRecorder {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async record(entry: UsageEntry): Promise<void> {
    await this.db.insert(usageEvents).values({ id: newId("use"), createdAt: nowIso(), ...entry });
  }
}
