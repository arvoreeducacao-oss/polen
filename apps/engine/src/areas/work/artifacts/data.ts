import { and, eq, ne, sql } from "drizzle-orm";
import { ArtifactDataValue, maxArtifactDataBytes, maxArtifactDataValueBytes } from "@polen/shared";
import type { Database } from "../../../db/client.ts";
import { nowIso } from "../../../ids.ts";
import { workArtifactData } from "../schema.ts";

export type WriteArtifactDataResult = { ok: true } | { ok: false; reason: "value_too_large" | "storage_full" };

export class ArtifactDataStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async read(artifactId: string, key: string): Promise<ArtifactDataValue | undefined> {
    const [row] = await this.db
      .select({ value: workArtifactData.value })
      .from(workArtifactData)
      .where(and(eq(workArtifactData.artifactId, artifactId), eq(workArtifactData.key, key)));
    if (!row) return undefined;
    const parsed = ArtifactDataValue.safeParse(parseStored(row.value));
    return parsed.success ? parsed.data : undefined;
  }

  async write(artifactId: string, key: string, value: ArtifactDataValue): Promise<WriteArtifactDataResult> {
    const serialized = JSON.stringify(value);
    const size = Buffer.byteLength(serialized, "utf8");
    if (size > maxArtifactDataValueBytes) return { ok: false, reason: "value_too_large" };
    const [others] = await this.db
      .select({ total: sql<number>`coalesce(sum(${workArtifactData.size}), 0)` })
      .from(workArtifactData)
      .where(and(eq(workArtifactData.artifactId, artifactId), ne(workArtifactData.key, key)));
    if (Number(others?.total ?? 0) + size > maxArtifactDataBytes) return { ok: false, reason: "storage_full" };
    const updatedAt = nowIso();
    await this.db
      .insert(workArtifactData)
      .values({ artifactId, key, value: serialized, size, updatedAt })
      .onConflictDoUpdate({
        target: [workArtifactData.artifactId, workArtifactData.key],
        set: { value: serialized, size, updatedAt },
      });
    return { ok: true };
  }

  async remove(artifactId: string, key: string): Promise<boolean> {
    const removed = await this.db
      .delete(workArtifactData)
      .where(and(eq(workArtifactData.artifactId, artifactId), eq(workArtifactData.key, key)))
      .returning({ key: workArtifactData.key });
    return removed.length > 0;
  }
}

function parseStored(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
