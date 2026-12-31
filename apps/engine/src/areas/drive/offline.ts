import { and, desc, eq } from "drizzle-orm";
import { DriveClientPolicy, DriveItem, DriveVersion, maxDriveOfflineList, type DriveOfflineList } from "@polen/shared";
import type { Database } from "../../db/client.ts";
import type { DriveClient } from "./client.ts";
import { driveOfflineBlobs, driveOfflineItems, driveOfflinePolicy, driveOfflineVersions } from "./schema.ts";

export const maxOfflineBlobBytes = 10 * 1024 * 1024;
export const offlinePolicyTtlMs = 10 * 60 * 1000;
export const offlineRetryMs = 60 * 1000;

const dayMs = 24 * 60 * 60 * 1000;

export type OfflineItem = { item: DriveItem; openedAt: string };

export class OfflineCopies {
  private readonly db: Database;
  private readonly client: DriveClient;
  private readonly now: () => Date;
  private known: { days: number | null; checkedAt: number } | null = null;

  constructor(options: { db: Database; client: DriveClient; now?: () => Date }) {
    this.db = options.db;
    this.client = options.client;
    this.now = options.now ?? (() => new Date());
  }

  async days(): Promise<number | null> {
    const now = this.now().getTime();
    if (this.known && now - this.known.checkedAt < offlinePolicyTtlMs) return this.known.days;
    const answer = await this.client.request("GET", "/client-policy", DriveClientPolicy);
    if (answer.ok) {
      const days = answer.data.offlineCopyDays;
      this.known = { days, checkedAt: now };
      await this.db
        .insert(driveOfflinePolicy)
        .values({ id: 1, days, checkedAt: this.now().toISOString() })
        .onConflictDoUpdate({ target: driveOfflinePolicy.id, set: { days, checkedAt: this.now().toISOString() } });
      if (days === null) await this.wipe();
      return days;
    }
    if (answer.error === "device_revoked") {
      await this.wipe();
      return null;
    }
    const [stored] = await this.db.select().from(driveOfflinePolicy).where(eq(driveOfflinePolicy.id, 1));
    const days = stored?.days ?? null;
    this.known = { days, checkedAt: now - offlinePolicyTtlMs + offlineRetryMs };
    return days;
  }

  private fresh(openedAt: string, days: number | null): boolean {
    return days !== null && Date.parse(openedAt) + days * dayMs > this.now().getTime();
  }

  async rememberItem(item: DriveItem): Promise<void> {
    if ((await this.days()) === null) return;
    const values = { item: JSON.stringify(item), openedAt: this.now().toISOString() };
    await this.db
      .insert(driveOfflineItems)
      .values({ itemId: item.id, ...values })
      .onConflictDoUpdate({ target: driveOfflineItems.itemId, set: values });
  }

  async rememberVersion(version: DriveVersion): Promise<void> {
    if ((await this.days()) === null) return;
    const { adminAuthorIds: _live, ...kept } = version;
    const value = JSON.stringify(kept);
    await this.db
      .insert(driveOfflineVersions)
      .values({ itemId: version.itemId, number: version.number, version: value })
      .onConflictDoUpdate({
        target: [driveOfflineVersions.itemId, driveOfflineVersions.number],
        set: { version: value },
      });
  }

  async rememberBlob(itemId: string, sha256: string, bytes: Uint8Array): Promise<void> {
    if (bytes.byteLength > maxOfflineBlobBytes || (await this.days()) === null) return;
    const data = Buffer.from(bytes);
    await this.db
      .insert(driveOfflineBlobs)
      .values({ itemId, sha256, data })
      .onConflictDoUpdate({ target: [driveOfflineBlobs.itemId, driveOfflineBlobs.sha256], set: { data } });
  }

  async item(itemId: string): Promise<OfflineItem | null> {
    const [row] = await this.db.select().from(driveOfflineItems).where(eq(driveOfflineItems.itemId, itemId));
    if (!row || !this.fresh(row.openedAt, await this.days())) return null;
    const item = DriveItem.safeParse(JSON.parse(row.item));
    return item.success ? { item: item.data, openedAt: row.openedAt } : null;
  }

  async version(itemId: string, number: number): Promise<DriveVersion | null> {
    if (!(await this.item(itemId))) return null;
    const [row] = await this.db
      .select()
      .from(driveOfflineVersions)
      .where(and(eq(driveOfflineVersions.itemId, itemId), eq(driveOfflineVersions.number, number)));
    if (!row) return null;
    const version = DriveVersion.safeParse(JSON.parse(row.version));
    return version.success ? version.data : null;
  }

  async blob(itemId: string, sha256: string): Promise<Uint8Array | null> {
    if (!(await this.item(itemId))) return null;
    const [row] = await this.db
      .select()
      .from(driveOfflineBlobs)
      .where(and(eq(driveOfflineBlobs.itemId, itemId), eq(driveOfflineBlobs.sha256, sha256)));
    return row ? new Uint8Array(row.data) : null;
  }

  async list(): Promise<DriveOfflineList> {
    const days = await this.days();
    if (days === null) return { days, items: [] };
    const rows = await this.db
      .select()
      .from(driveOfflineItems)
      .orderBy(desc(driveOfflineItems.openedAt))
      .limit(maxDriveOfflineList);
    const items = rows.flatMap((row) => {
      if (!this.fresh(row.openedAt, days)) return [];
      const item = DriveItem.safeParse(JSON.parse(row.item));
      return item.success ? [{ item: item.data, openedAt: row.openedAt }] : [];
    });
    return { days, items };
  }

  async forget(itemId: string): Promise<void> {
    await this.db.delete(driveOfflineBlobs).where(eq(driveOfflineBlobs.itemId, itemId));
    await this.db.delete(driveOfflineVersions).where(eq(driveOfflineVersions.itemId, itemId));
    await this.db.delete(driveOfflineItems).where(eq(driveOfflineItems.itemId, itemId));
  }

  async purgeExpired(): Promise<number> {
    const days = await this.days();
    const rows = await this.db
      .select({ itemId: driveOfflineItems.itemId, openedAt: driveOfflineItems.openedAt })
      .from(driveOfflineItems);
    const expired = rows.filter((row) => !this.fresh(row.openedAt, days));
    for (const row of expired) await this.forget(row.itemId);
    return expired.length;
  }

  async wipe(): Promise<void> {
    this.known = null;
    await this.db.delete(driveOfflineBlobs);
    await this.db.delete(driveOfflineVersions);
    await this.db.delete(driveOfflineItems);
  }
}
