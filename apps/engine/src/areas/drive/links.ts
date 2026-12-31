import { and, desc, eq } from "drizzle-orm";
import { DriveSaveSource, type DriveLink } from "@polen/shared";
import type { Database } from "../../db/client.ts";
import { driveLinks, driveVersionMap } from "./schema.ts";

export type StoredLink = DriveLink & { localVersion: string };

const artifactVersionPattern = /^[1-9]\d*$/;

export function publicLink(link: StoredLink): DriveLink {
  const { localVersion, ...rest } = link;
  const synced = link.kind === "artifact" && artifactVersionPattern.test(localVersion) ? Number(localVersion) : null;
  return synced === null ? rest : { ...rest, syncedVersion: synced };
}

function storedLink(kind: DriveSaveSource, row: typeof driveLinks.$inferSelect): StoredLink {
  return {
    kind,
    localId: row.localId,
    itemId: row.itemId,
    version: row.version,
    savedAt: row.savedAt,
    includeAttachments: row.includeAttachments,
    syncError: row.syncError,
    localVersion: row.localVersion,
  };
}

export class DriveLinks {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async get(kind: DriveSaveSource, localId: string): Promise<StoredLink | null> {
    const [row] = await this.db
      .select()
      .from(driveLinks)
      .where(and(eq(driveLinks.localKind, kind), eq(driveLinks.localId, localId)));
    return row ? storedLink(kind, row) : null;
  }

  async forItem(kind: DriveSaveSource, itemId: string, limit: number): Promise<StoredLink[]> {
    const rows = await this.db
      .select()
      .from(driveLinks)
      .where(and(eq(driveLinks.localKind, kind), eq(driveLinks.itemId, itemId)))
      .orderBy(desc(driveLinks.savedAt))
      .limit(limit);
    return rows.map((row) => storedLink(kind, row));
  }

  async list(limit: number): Promise<DriveLink[]> {
    const rows = await this.db.select().from(driveLinks).limit(limit);
    return rows.flatMap((row) => {
      const kind = DriveSaveSource.safeParse(row.localKind);
      if (!kind.success) return [];
      return [publicLink(storedLink(kind.data, row))];
    });
  }

  async put(link: StoredLink): Promise<void> {
    const values = {
      itemId: link.itemId,
      version: link.version,
      savedAt: link.savedAt,
      includeAttachments: link.includeAttachments,
      syncError: link.syncError,
      localVersion: link.localVersion,
    };
    await this.db
      .insert(driveLinks)
      .values({ localKind: link.kind, localId: link.localId, ...values })
      .onConflictDoUpdate({ target: [driveLinks.localKind, driveLinks.localId], set: values });
  }

  async remove(kind: DriveSaveSource, localId: string): Promise<void> {
    await this.db
      .delete(driveVersionMap)
      .where(and(eq(driveVersionMap.localKind, kind), eq(driveVersionMap.localId, localId)));
    await this.db.delete(driveLinks).where(and(eq(driveLinks.localKind, kind), eq(driveLinks.localId, localId)));
  }

  async mapVersion(kind: DriveSaveSource, localId: string, localVersion: string, driveVersion: number): Promise<void> {
    await this.db
      .insert(driveVersionMap)
      .values({ localKind: kind, localId, localVersion, driveVersion })
      .onConflictDoUpdate({
        target: [driveVersionMap.localKind, driveVersionMap.localId, driveVersionMap.localVersion],
        set: { driveVersion },
      });
  }

  async versionMap(kind: DriveSaveSource, localId: string, limit: number): Promise<{ local: string; drive: number }[]> {
    const rows = await this.db
      .select({ local: driveVersionMap.localVersion, drive: driveVersionMap.driveVersion })
      .from(driveVersionMap)
      .where(and(eq(driveVersionMap.localKind, kind), eq(driveVersionMap.localId, localId)))
      .orderBy(desc(driveVersionMap.driveVersion))
      .limit(limit);
    return rows;
  }

  async markFailed(kind: DriveSaveSource, localId: string, error: string): Promise<void> {
    await this.db
      .update(driveLinks)
      .set({ syncError: error })
      .where(and(eq(driveLinks.localKind, kind), eq(driveLinks.localId, localId)));
  }
}
