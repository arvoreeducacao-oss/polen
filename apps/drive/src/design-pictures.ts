import { createHash } from "node:crypto";
import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  type Design,
  type DesignFrame,
  designFrameIdPattern,
  designPictureContentPattern,
  designPictureFrame,
  designPictureFramePattern,
  designPictureSize,
  designPictureSource,
  designPictureWidths,
  type DriveArtifactFile,
  DriveId,
  type DriveItem,
  isDesignPictureWidth,
  textUsesFile,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import type { DriveCaller, DriveEnv } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { lockBlob } from "./blobs.ts";
import { frameRenderDocument, maxDesignPictureArea, maxDesignPictureWidth, savedDesign } from "./design-mcp.ts";
import { roomFilesOf } from "./document-room-files.ts";
import { DriveFailure, getItem } from "./items.ts";
import type { ScreenShots } from "./screen-shots.ts";

export const designPictureRenderVersion = 2;
export const designPictureKeepDays = 30;
export const designPictureTouchMs = 24 * 60 * 60 * 1000;
export const designPictureConcurrency = 1;
const savedDesignCacheSize = 16;
const minRenderSide = 120;
const leftToTheBrowser = new TextEncoder().encode("drawn by each browser, in its own fonts");

const PictureRow = z.object({ sha256: z.string(), used_at: z.coerce.date() });

export function sha256Hex(text: string | Uint8Array): string {
  return createHash("sha256").update(text).digest("hex");
}

export function designPictureContent(design: Pick<Design, "css">, frame: Pick<DesignFrame, "html">): string {
  return sha256Hex(designPictureSource(design.css, frame.html));
}

export function referencedFiles(text: string, held: readonly { id: string; blob: { sha256: string } }[]): string[] {
  return held
    .filter((file) => textUsesFile(text, file.id))
    .map((file) => `${file.id}:${file.blob.sha256}`)
    .sort();
}

export function designPictureKey(input: {
  content: string;
  companyCss: string;
  files: readonly string[];
  frame: Pick<DesignFrame, "width" | "height">;
  width: number;
}): string {
  return sha256Hex(
    JSON.stringify([
      designPictureRenderVersion,
      input.content,
      sha256Hex(input.companyCss),
      input.files,
      input.frame.width,
      input.frame.height,
      input.width,
    ]),
  );
}

export function canDrawFrame(frame: Pick<DesignFrame, "width" | "height">): boolean {
  return (
    frame.width >= minRenderSide &&
    frame.height >= minRenderSide &&
    frame.width <= maxDesignPictureWidth &&
    frame.width * frame.height <= maxDesignPictureArea
  );
}

function slots(limit: number) {
  let busy = 0;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (busy >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    busy += 1;
    try {
      return await work();
    } finally {
      busy -= 1;
      waiting.shift()?.();
    }
  };
}

type SavedDesign = { design: Design; files: readonly DriveArtifactFile[] };

export type DesignPictureDeps = { sql: Sql; blobs: BlobStore; shots: ScreenShots; now?: () => Date };

export class DesignPictures {
  private readonly deps: DesignPictureDeps;
  private readonly designs = new Map<string, Promise<SavedDesign>>();
  private readonly drawing = new Map<string, Promise<void>>();
  private readonly run = slots(designPictureConcurrency);

  constructor(deps: DesignPictureDeps) {
    this.deps = deps;
  }

  get canDraw(): boolean {
    return this.deps.shots.canRender;
  }

  async picture(
    caller: DriveCaller,
    itemId: string,
    frameId: string,
    width: number,
    content: string,
    size?: string,
  ): Promise<{ bytes: Uint8Array; key: string }> {
    if (!isDesignPictureWidth(width)) throw new DriveFailure("invalid", 400);
    if (!this.canDraw) throw new DriveFailure("unavailable", 409);
    const item = await getItem(this.deps.sql, caller, itemId);
    const saved = await this.saved(item);
    const design = saved.design;
    const frame = design.frames.find((each) => each.id === frameId);
    if (!frame) throw new DriveFailure("not_found", 404);
    if (designPictureContent(design, frame) !== content || (size && size !== designPictureFrame(frame))) {
      throw new DriveFailure("version_conflict", 409);
    }
    if (!canDrawFrame(frame)) throw new DriveFailure("value_too_large", 413);
    const held = [...saved.files, ...(await roomFilesOf(this.deps.sql, item.id))];
    const text = `${design.css}\n${frame.html}`;
    const companyFonts = this.deps.shots.companyFonts;
    const companyCss = companyFonts ? (await companyFonts.css(caller.personId, text)).css : "";
    const base = { content, companyCss, files: referencedFiles(text, held), frame };
    const keys = new Map<number, string>(
      designPictureWidths.map((each) => [each, designPictureKey({ ...base, width: each })] as const),
    );
    const key = keys.get(width) as string;
    const stored = await this.stored(item.id, key);
    if (stored && Buffer.compare(stored, leftToTheBrowser) === 0) throw new DriveFailure("unavailable", 409);
    if (stored) return { bytes: stored, key };
    const job = `${item.id}:${keys.get(designPictureWidths[0])}`;
    if (!this.drawing.has(job)) {
      const drawn = this.run(async () => {
        if (await this.isCurrent(caller, item.id, frame, content)) {
          await this.draw(caller, item.id, design, frame, held, keys);
        }
      })
        .catch(() => undefined)
        .finally(() => this.drawing.delete(job));
      this.drawing.set(job, drawn);
    }
    throw new DriveFailure("unavailable", 409);
  }

  private async isCurrent(caller: DriveCaller, itemId: string, frame: DesignFrame, content: string): Promise<boolean> {
    const { design } = await this.saved(await getItem(this.deps.sql, caller, itemId));
    const now = design.frames.find((each) => each.id === frame.id);
    return (
      now !== undefined &&
      now.width === frame.width &&
      now.height === frame.height &&
      designPictureContent(design, now) === content
    );
  }

  private async saved(item: DriveItem): Promise<SavedDesign> {
    const cacheKey = `${item.id}:${item.currentVersion}`;
    let found = this.designs.get(cacheKey);
    if (!found) {
      found = savedDesign(this.deps, item).then((saved) => ({
        design: saved.design,
        files: saved.manifest.files ?? [],
      }));
      found.catch(() => this.designs.delete(cacheKey));
      this.designs.set(cacheKey, found);
      while (this.designs.size > savedDesignCacheSize) this.designs.delete(this.designs.keys().next().value as string);
    }
    return found;
  }

  private async stored(itemId: string, key: string): Promise<Uint8Array | null> {
    const found = await this.deps.sql.query(
      "SELECT sha256, used_at FROM design_frame_pictures WHERE item_id = $1 AND picture_key = $2",
      [itemId, key],
    );
    if (!found.rows[0]) return null;
    const row = PictureRow.parse(found.rows[0]);
    const blob = await this.deps.blobs.get(row.sha256);
    if (!blob) return null;
    const now = this.now();
    if (now.getTime() - row.used_at.getTime() > designPictureTouchMs) {
      await this.deps.sql.query(
        "UPDATE design_frame_pictures SET used_at = $3 WHERE item_id = $1 AND picture_key = $2",
        [itemId, key, now.toISOString()],
      );
    }
    return new Uint8Array(await new Response(blob.body).arrayBuffer());
  }

  private async draw(
    caller: DriveCaller,
    itemId: string,
    design: Design,
    frame: DesignFrame,
    held: readonly DriveArtifactFile[],
    keys: ReadonlyMap<number, string>,
  ): Promise<void> {
    const document = await frameRenderDocument(this.deps, caller, design, frame, held);
    const widths = designPictureWidths.map((each) => designPictureSize(frame, each).width);
    const { pictures, fontsLocal } = await this.deps.shots.pictures(
      document.html,
      { width: frame.width, height: frame.height },
      [...new Set(widths)],
    );
    const now = this.now().toISOString();
    await this.deps.sql.transaction(async (tx) => {
      for (const tier of designPictureWidths) {
        const bytes = fontsLocal.length > 0 ? leftToTheBrowser : pictures[designPictureSize(frame, tier).width];
        const key = keys.get(tier);
        if (!bytes || !key) continue;
        const sha256 = sha256Hex(bytes);
        await lockBlob(tx, sha256);
        const known = await tx.query("SELECT 1 FROM blobs WHERE sha256 = $1", [sha256]);
        if (known.rows.length === 0) {
          await this.deps.blobs.put(sha256, bytes);
          await tx.query("INSERT INTO blobs (sha256, size) VALUES ($1, $2)", [sha256, bytes.byteLength]);
        }
        await tx.query(
          `INSERT INTO design_frame_pictures (item_id, picture_key, sha256, created_at, used_at)
           VALUES ($1, $2, $3, $4, $4)
           ON CONFLICT (item_id, picture_key) DO UPDATE SET sha256 = EXCLUDED.sha256, used_at = EXCLUDED.used_at`,
          [itemId, key, sha256, now],
        );
      }
    });
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }
}

export async function pruneDesignPictures(sql: Sql, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - designPictureKeepDays * 24 * 60 * 60 * 1000).toISOString();
  const deleted = await sql.query("DELETE FROM design_frame_pictures WHERE used_at < $1 RETURNING 1", [cutoff]);
  return deleted.rows.length;
}

const FrameIdParam = z.string().regex(designFrameIdPattern);

function itemIdOf(c: Context<DriveEnv>): string {
  const parsed = DriveId.safeParse(c.req.param("id"));
  if (!parsed.success) throw new DriveFailure("not_found", 404);
  return parsed.data;
}

export function designPictureRoutes(pictures: DesignPictures): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();
  routes.get("/items/:id/design-pictures/:frameId", async (c) => {
    const frameId = FrameIdParam.safeParse(c.req.param("frameId"));
    const width = Number(c.req.query("width"));
    const content = c.req.query("content") ?? "";
    const size = c.req.query("frame");
    if (
      !frameId.success ||
      !designPictureContentPattern.test(content) ||
      (size !== undefined && !designPictureFramePattern.test(size))
    ) {
      throw new DriveFailure("invalid", 400);
    }
    const found = await pictures.picture(c.get("caller"), itemIdOf(c), frameId.data, width, content, size);
    return new Response(found.bytes, {
      status: 200,
      headers: {
        "content-type": "image/webp",
        "content-length": String(found.bytes.byteLength),
        "cache-control": "private, max-age=3600",
        "x-content-type-options": "nosniff",
      },
    });
  });
  return routes;
}
