import { asc, eq, inArray } from "drizzle-orm";
import {
  DriveId,
  DriveOpenImported,
  DrivePin,
  DriveShortcut,
  DriveShortcutList,
  DriveUnpinned,
  maxDriveOpenImport,
  type DriveOpenImportBody,
} from "@polen/shared";
import type { Database } from "../../db/client.ts";
import type { DriveClient, DriveResult } from "./client.ts";
import { driveOpens, drivePins } from "./schema.ts";

export const carryOverRetryMs = 60 * 1000;

const emptyShortcuts: DriveShortcutList = { pins: [], recent: [], frequent: [] };
const settledByDrive = new Set(["not_found", "forbidden", "storage_full"]);

export type PinResult = DriveResult<DrivePin> | { ok: false; status: 409; error: "too_many" };

const encoded = (itemId: string) => encodeURIComponent(itemId);

export class DriveShortcuts {
  private readonly db: Database;
  private readonly client: DriveClient;
  private readonly now: () => Date;
  private carried = false;
  private carrying: Promise<void> | null = null;
  private lastAttempt = 0;

  constructor(options: { db: Database; client: DriveClient; now?: () => Date }) {
    this.db = options.db;
    this.client = options.client;
    this.now = options.now ?? (() => new Date());
  }

  async list(): Promise<DriveShortcutList> {
    await this.carryOver();
    const listed = await this.client.request("GET", "/shortcuts", DriveShortcutList);
    return listed.ok ? listed.data : emptyShortcuts;
  }

  async opened(itemId: string): Promise<DriveResult<DriveShortcut>> {
    await this.carryOver();
    return this.client.request("POST", `/shortcuts/opens/${encoded(itemId)}`, DriveShortcut);
  }

  async pin(itemId: string): Promise<PinResult> {
    await this.carryOver();
    const pinned = await this.client.request("PUT", `/shortcuts/pins/${encoded(itemId)}`, DrivePin);
    if (!pinned.ok && pinned.error === "storage_full") return { ok: false, status: 409, error: "too_many" };
    return pinned;
  }

  async unpin(itemId: string): Promise<DriveResult<DriveUnpinned>> {
    await this.carryOver();
    return this.client.request("DELETE", `/shortcuts/pins/${encoded(itemId)}`, DriveUnpinned);
  }

  carryOver(): Promise<void> {
    if (this.carried) return Promise.resolve();
    if (this.carrying) return this.carrying;
    const now = this.now().getTime();
    if (now - this.lastAttempt < carryOverRetryMs) return Promise.resolve();
    this.lastAttempt = now;
    this.carrying = this.sendLocalRows()
      .then((done) => {
        this.carried = done;
      })
      .catch(() => undefined)
      .finally(() => {
        this.carrying = null;
      });
    return this.carrying;
  }

  private async sendLocalRows(): Promise<boolean> {
    const pins = await this.db.select().from(drivePins).orderBy(asc(drivePins.pinnedAt));
    for (const row of pins) {
      if (DriveId.safeParse(row.itemId).success) {
        const sent = await this.client.request("PUT", `/shortcuts/pins/${encoded(row.itemId)}`, DrivePin);
        if (!sent.ok && !settledByDrive.has(sent.error)) return false;
      }
      await this.db.delete(drivePins).where(eq(drivePins.itemId, row.itemId));
    }
    const opens = await this.db.select().from(driveOpens).orderBy(asc(driveOpens.openedAt));
    const sendable = opens.flatMap((row) => {
      const time = Date.parse(row.openedAt);
      return DriveId.safeParse(row.itemId).success && Number.isFinite(time)
        ? [{ rowId: row.id, itemId: row.itemId, openedAt: new Date(time).toISOString() }]
        : [];
    });
    const sendableIds = new Set(sendable.map((row) => row.rowId));
    const unusable = opens.filter((row) => !sendableIds.has(row.id)).map((row) => row.id);
    if (unusable.length > 0) await this.db.delete(driveOpens).where(inArray(driveOpens.id, unusable));
    for (let start = 0; start < sendable.length; start += maxDriveOpenImport) {
      const chunk = sendable.slice(start, start + maxDriveOpenImport);
      const body: DriveOpenImportBody = {
        opens: chunk.map((row) => ({ itemId: row.itemId, openedAt: row.openedAt })),
      };
      const sent = await this.client.request("POST", "/shortcuts/opens", DriveOpenImported, body);
      if (!sent.ok) return false;
      await this.db.delete(driveOpens).where(
        inArray(
          driveOpens.id,
          chunk.map((row) => row.rowId),
        ),
      );
    }
    return true;
  }
}
