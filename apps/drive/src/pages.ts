import { createHash } from "node:crypto";
import { z } from "zod";
import {
  DrivePageManifest,
  drivePageAddress,
  maxDrivePageTabVersions,
  type DriveBlobRef,
  type DrivePageContent,
  type DrivePagePublished,
  type DrivePageTab,
  type DriveVersionMadeBy,
  type PublishPageBody,
} from "@polen/shared";
import { appendAudit } from "./audit.ts";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { uploadBlob } from "./blobs.ts";
import { DriveFailure, attachBlobs, getItem, insertItem, requireAccess } from "./items.ts";
import { applyStatus } from "./statuses.ts";
import type { Sql } from "@polen/service";

export const pageAddressLockClass = 7_301_447;

const htmlMediaType = "text/html";
const markdownMediaType = "text/markdown";

const IdRow = z.object({ id: z.string() });
const ManifestRow = z.object({ manifest: z.unknown() });

function isHtml(ref: DriveBlobRef): boolean {
  return (ref.mediaType.split(";")[0]?.trim().toLowerCase() ?? "") === htmlMediaType;
}

async function contentOf(
  sql: Sql,
  blobs: BlobStore,
  caller: DriveCaller,
  input: PublishPageBody,
): Promise<DrivePageContent> {
  if (input.link) return { type: "link", url: input.link.url, title: input.link.title };
  if (input.markdown !== undefined) {
    const bytes = new TextEncoder().encode(input.markdown);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await uploadBlob(sql, blobs, caller, sha256, bytes);
    return {
      type: "markdown",
      blob: {
        sha256,
        size: bytes.byteLength,
        mediaType: `${markdownMediaType};charset=utf-8`,
        name: `${input.tab}.md`,
      },
    };
  }
  if (input.blob) {
    if (!isHtml(input.blob)) throw new DriveFailure("invalid", 400);
    return { type: "html", blob: input.blob };
  }
  const bytes = new TextEncoder().encode(input.html ?? "");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await uploadBlob(sql, blobs, caller, sha256, bytes);
  return {
    type: "html",
    blob: { sha256, size: bytes.byteLength, mediaType: `${htmlMediaType};charset=utf-8`, name: `${input.tab}.html` },
  };
}

function sameContent(a: DrivePageContent, b: DrivePageContent): boolean {
  if (a.type === "html" && b.type === "html") return a.blob.sha256 === b.blob.sha256;
  if (a.type === "markdown" && b.type === "markdown") return a.blob.sha256 === b.blob.sha256;
  if (a.type === "link" && b.type === "link") return a.url === b.url && a.title === b.title;
  return false;
}

function madeByColumns(madeBy: DriveVersionMadeBy | undefined): [string, string | null] {
  return madeBy?.type === "ai" ? ["ai", madeBy.model] : ["person", null];
}

export async function findPage(
  tx: Sql,
  caller: DriveCaller,
  folderId: string | null,
  address: string,
): Promise<string | null> {
  const found =
    folderId === null
      ? await tx.query(
          `SELECT id FROM items WHERE kind = 'page' AND parent_id IS NULL AND owner_id = $1 AND address = $2
           AND trashed_at IS NULL ORDER BY updated_at DESC, id LIMIT 1`,
          [caller.personId, address],
        )
      : await tx.query(
          `SELECT id FROM items WHERE kind = 'page' AND parent_id = $1 AND address = $2
           AND trashed_at IS NULL ORDER BY updated_at DESC, id LIMIT 1`,
          [folderId, address],
        );
  return found.rows[0] ? IdRow.parse(found.rows[0]).id : null;
}

export async function currentManifest(tx: Sql, itemId: string, version: number): Promise<DrivePageManifest> {
  if (version === 0) return { kind: "page", tabs: {} };
  const result = await tx.query("SELECT manifest FROM versions WHERE item_id = $1 AND number = $2", [itemId, version]);
  const parsed = DrivePageManifest.safeParse(result.rows[0] ? ManifestRow.parse(result.rows[0]).manifest : null);
  if (!parsed.success) throw new DriveFailure("invalid", 400);
  return parsed.data;
}

export async function lockPageAddress(
  tx: Sql,
  caller: DriveCaller,
  folderId: string | null,
  title: string,
): Promise<void> {
  const scope = folderId ?? `root:${caller.personId}`;
  await tx.query("SELECT pg_advisory_xact_lock($1, hashtext($2))", [
    pageAddressLockClass,
    `${scope}/${drivePageAddress(title)}`,
  ]);
}

export type PublishPageOptions = { at?: Date; itemId?: string };

export async function publishPage(
  sql: Sql,
  blobs: BlobStore,
  caller: DriveCaller,
  input: PublishPageBody,
  options: PublishPageOptions = {},
): Promise<DrivePagePublished> {
  const content = await contentOf(sql, blobs, caller, input);
  const address = drivePageAddress(input.title);
  const at = options.at ?? new Date();
  const outcome = await sql.transaction(async (tx) => {
    if (input.folderId !== null) {
      const folder = await requireAccess(tx, caller, input.folderId, "write");
      if (folder.kind !== "folder") throw new DriveFailure("invalid", 400);
    }
    await lockPageAddress(tx, caller, input.folderId, input.title);
    const existing = options.itemId ?? (await findPage(tx, caller, input.folderId, address));
    let itemId: string;
    let current: number;
    if (existing === null) {
      itemId = await insertItem(tx, caller, { kind: "page", title: input.title, parentId: input.folderId });
      if (options.at)
        await tx.query("UPDATE items SET created_at = $2::timestamptz WHERE id = $1", [itemId, at.toISOString()]);
      current = 0;
      await appendAudit(tx, {
        actorId: caller.personId,
        deviceId: caller.deviceId,
        action: "item.created",
        itemId,
        details: { kind: "page" },
      });
    } else {
      const row = await requireAccess(tx, caller, existing, "write");
      if (row.kind !== "page") throw new DriveFailure("invalid", 400);
      itemId = row.id;
      const locked = await tx.query<{ current_version: number }>(
        "SELECT current_version FROM items WHERE id = $1 FOR UPDATE",
        [itemId],
      );
      current = Number(locked.rows[0]?.current_version ?? 0);
    }
    const manifest = await currentManifest(tx, itemId, current);
    const trail = manifest.tabs[input.tab] ?? [];
    const last = trail.at(-1);
    const unchanged = last !== undefined && sameContent(last.content, content);
    let tabVersion = last?.number ?? 0;
    if (!unchanged) {
      const next = current + 1;
      tabVersion += 1;
      const entry = {
        number: tabVersion,
        itemVersion: next,
        content,
        label: input.label ?? null,
        authorId: caller.personId,
        createdAt: at.toISOString(),
      };
      const tabs: Partial<Record<DrivePageTab, typeof trail>> = {
        ...manifest.tabs,
        [input.tab]: [...trail, entry].slice(-maxDrivePageTabVersions),
      };
      const written = DrivePageManifest.parse({ kind: "page", tabs });
      await tx.query(
        `INSERT INTO versions (item_id, number, author_id, made_by, made_by_model, manifest, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)`,
        [itemId, next, caller.personId, ...madeByColumns(input.madeBy), JSON.stringify(written), at.toISOString()],
      );
      await attachBlobs(tx, caller, { itemId, number: next }, written);
      await tx.query("UPDATE items SET current_version = $2, updated_at = $3::timestamptz WHERE id = $1", [
        itemId,
        next,
        at.toISOString(),
      ]);
      await appendAudit(tx, {
        actorId: caller.personId,
        deviceId: caller.deviceId,
        action: "item.version_added",
        itemId,
        details: {
          version: next,
          tab: input.tab,
          tabVersion,
          ...(input.madeBy?.type === "ai" ? { madeBy: "ai", model: input.madeBy.model } : {}),
        },
      });
    }
    const label = input.label ?? (existing === null ? "draft" : null);
    const status =
      label === null
        ? null
        : await applyStatus(
            tx,
            caller,
            { id: itemId, kind: "page" },
            label,
            existing !== null && input.reopen,
            options.at ?? null,
          );
    return { itemId, created: existing === null, tabVersion, unchanged, status };
  });
  const item = await getItem(sql, caller, outcome.itemId);
  if (!item.status) throw new DriveFailure("invalid", 400);
  return {
    item,
    created: outcome.created,
    tab: input.tab,
    tabVersion: outcome.tabVersion,
    unchanged: outcome.unchanged,
    status: item.status,
    statusMoved: outcome.status?.moved ?? false,
  };
}
