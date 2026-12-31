import { createHash } from "node:crypto";
import { z } from "zod";
import { ScreenPartPins } from "@polen/shared";
import type { Sql } from "@polen/service";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore, StoredBlob } from "./blob-store.ts";
import { lockBlob } from "./blobs.ts";
import { DriveFailure } from "./items.ts";
import { openFile } from "./screens.ts";
import { composedScreen } from "./screens-viewer.ts";
import type { BoardPictureRequest } from "./board-picture.ts";
import type { Inspected, Rendered, ScreenRenderer } from "./screen-render.ts";
import type { CompanyFontSource } from "./company-fonts.ts";

export const mobileSize = { width: 375, height: 812 } as const;
const retryAfterFailureMs = 5 * 60 * 1000;

const VersionState = z.object({
  screen_id: z.string(),
  latest_version: z.coerce.number().int(),
  official_version: z.coerce.number().int().nullable(),
  archived_at: z.coerce.date().nullable(),
  width: z.coerce.number().int(),
  height: z.coerce.number().int(),
  parts: ScreenPartPins,
  shot_sha256: z.string().nullable(),
  thumb_sha256: z.string().nullable(),
  shot_key: z.string().nullable(),
  head_html: z.string(),
});
type VersionState = z.infer<typeof VersionState>;

const PartLatest = z.object({ name: z.string(), latest: z.coerce.number().int() });

export type ShotAsset = "shot" | "thumb";
export type Capture = { png: Uint8Array; fontsMissing: string[]; size: { width: number; height: number } };

export class ScreenShots {
  private readonly running = new Map<string, Promise<void>>();
  private readonly failedAt = new Map<string, number>();

  private readonly sql: Sql;
  private readonly store: BlobStore;
  private readonly renderer: ScreenRenderer | null;
  private readonly now: () => number;
  companyFonts: CompanyFontSource | null = null;

  constructor(sql: Sql, store: BlobStore, renderer: ScreenRenderer | null, now: () => number = Date.now) {
    this.sql = sql;
    this.store = store;
    this.renderer = renderer;
    this.now = now;
  }

  get canRender(): boolean {
    return this.renderer !== null;
  }

  async asset(caller: DriveCaller, itemId: string, key: string, number: number, asset: ShotAsset): Promise<StoredBlob> {
    const { fileId } = await openFile(this.sql, caller, itemId, "read");
    let state = await this.state(fileId, key, number);
    const wanted = await this.keyOf(fileId, state, number);
    const fresh = state.shot_sha256 !== null && (state.shot_key === null || state.shot_key === wanted);
    if (!fresh || (asset === "thumb" && state.thumb_sha256 === null)) {
      await this.refresh(caller, itemId, fileId, key, number, state, wanted, fresh).catch(() => null);
      state = await this.state(fileId, key, number);
    }
    const sha256 = asset === "shot" ? state.shot_sha256 : (state.thumb_sha256 ?? state.shot_sha256);
    if (!sha256) throw new DriveFailure("not_found", 404);
    const blob = await this.store.get(sha256);
    if (!blob) throw new DriveFailure("not_found", 404);
    return blob;
  }

  async capture(
    caller: DriveCaller,
    itemId: string,
    key: string,
    number: number,
    options: { mobile?: boolean; fullPage?: boolean } = {},
  ): Promise<Capture> {
    if (!this.renderer) throw new DriveFailure("unavailable", 409);
    const { fileId } = await openFile(this.sql, caller, itemId, "read");
    const state = await this.state(fileId, key, number);
    const size = options.mobile ? mobileSize : { width: state.width, height: state.height };
    const html = await composedScreen(this.sql, this.store, caller, itemId, key, number);
    const done = await this.renderer.render({ html, ...size, fullPage: options.fullPage ?? false });
    if (!options.mobile && !options.fullPage) {
      await this.save(state, number, await this.keyOf(fileId, state, number), done).catch(() => null);
    }
    return { png: done.png, fontsMissing: done.fontsMissing, size };
  }

  async picture(html: string, size: { width: number; height: number }): Promise<Capture> {
    if (!this.renderer) throw new DriveFailure("unavailable", 409);
    const done = await this.renderer.render({ html, ...size, fullPage: false });
    return { png: done.png, fontsMissing: done.fontsMissing, size };
  }

  async pictures(
    html: string,
    size: { width: number; height: number },
    widths: readonly number[],
  ): Promise<{ pictures: Record<number, Uint8Array>; fontsLocal: string[] }> {
    if (!this.renderer) throw new DriveFailure("unavailable", 409);
    const done = await this.renderer.render({ html, ...size, fullPage: false, pictureWidths: [...widths] });
    return { pictures: done.pictures ?? {}, fontsLocal: done.fontsLocal ?? [] };
  }

  async board(request: BoardPictureRequest): Promise<Uint8Array> {
    if (!this.renderer?.board) throw new DriveFailure("unavailable", 409);
    return this.renderer.board(request);
  }

  async inspect(
    caller: DriveCaller,
    itemId: string,
    key: string,
    number: number,
    el: string | null,
  ): Promise<Inspected> {
    if (!this.renderer) throw new DriveFailure("unavailable", 409);
    const { fileId } = await openFile(this.sql, caller, itemId, "read");
    const state = await this.state(fileId, key, number);
    const html = await composedScreen(this.sql, this.store, caller, itemId, key, number);
    return this.renderer.inspect({ html, width: state.width, height: state.height, el });
  }

  private async refresh(
    caller: DriveCaller,
    itemId: string,
    fileId: string,
    key: string,
    number: number,
    state: VersionState,
    wanted: string,
    fresh: boolean,
  ): Promise<void> {
    const renderer = this.renderer;
    if (!renderer) return;
    const job = `${state.screen_id}:${number}:${fresh ? "thumb" : wanted}`;
    const failed = this.failedAt.get(job);
    if (failed !== undefined && this.now() - failed < retryAfterFailureMs) return;
    const running = this.running.get(job);
    if (running) return running;
    const work = (async () => {
      if (fresh && state.shot_sha256) {
        const shot = await this.store.get(state.shot_sha256);
        if (!shot) return;
        const thumb = await renderer.thumbnail(new Uint8Array(await new Response(shot.body).arrayBuffer()));
        await this.saveThumb(state, number, state.shot_sha256, thumb);
        return;
      }
      const html = await composedScreen(this.sql, this.store, caller, itemId, key, number);
      await this.save(state, number, wanted, await renderer.render({ html, width: state.width, height: state.height }));
    })()
      .then(() => {
        this.failedAt.delete(job);
      })
      .catch((error: unknown) => {
        this.failedAt.set(job, this.now());
        const reason = error instanceof Error ? error.message.split("\n")[0] : "unknown error";
        process.stderr.write(`Screen picture for ${key} v${number} failed: ${reason}\n`);
        throw error;
      })
      .finally(() => this.running.delete(job));
    this.running.set(job, work);
    return work;
  }

  private async state(fileId: string, key: string, number: number): Promise<VersionState> {
    const result = await this.sql.query(
      `SELECT s.id AS screen_id, s.latest_version, s.official_version, s.archived_at,
              v.width, v.height, v.parts, v.shot_sha256, v.thumb_sha256, v.shot_key, f.head_html
       FROM screens s
       JOIN screen_versions v ON v.screen_id = s.id AND v.number = $3
       JOIN screens_files f ON f.item_id = s.file_id
       WHERE s.file_id = $1 AND s.key = $2`,
      [fileId, key, number],
    );
    if (!result.rows[0]) throw new DriveFailure("not_found", 404);
    return VersionState.parse(result.rows[0]);
  }

  private async keyOf(fileId: string, state: VersionState, number: number): Promise<string> {
    const names = Object.keys(state.parts).sort();
    const follows = number === state.latest_version && state.official_version !== number && state.archived_at === null;
    const chosen: Record<string, number> = {};
    if (names.length > 0 && follows) {
      const latest = await this.sql.query(
        "SELECT name, max(number) AS latest FROM screen_parts WHERE file_id = $1 AND name = ANY($2::text[]) GROUP BY name",
        [fileId, names],
      );
      for (const raw of latest.rows) {
        const row = PartLatest.parse(raw);
        chosen[row.name] = row.latest;
      }
    }
    for (const name of names) chosen[name] ??= state.parts[name] ?? 0;
    const head = createHash("sha256").update(state.head_html).digest("hex");
    return createHash("sha256")
      .update(JSON.stringify({ head, parts: chosen }))
      .digest("hex");
  }

  private async put(tx: Sql, bytes: Uint8Array): Promise<string> {
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await lockBlob(tx, sha256);
    const known = await tx.query("SELECT 1 FROM blobs WHERE sha256 = $1", [sha256]);
    if (known.rows.length === 0) {
      await this.store.put(sha256, bytes);
      await tx.query("INSERT INTO blobs (sha256, size) VALUES ($1, $2)", [sha256, bytes.byteLength]);
    }
    return sha256;
  }

  private async save(state: VersionState, number: number, shotKey: string, done: Rendered): Promise<void> {
    await this.sql.transaction(async (tx) => {
      const shot = await this.put(tx, done.png);
      const thumb = await this.put(tx, done.thumb);
      await tx.query(
        `UPDATE screen_versions SET shot_sha256 = $3, thumb_sha256 = $4, shot_key = $5
         WHERE screen_id = $1 AND number = $2`,
        [state.screen_id, number, shot, thumb, shotKey],
      );
    });
  }

  private async saveThumb(state: VersionState, number: number, shot: string, bytes: Uint8Array): Promise<void> {
    await this.sql.transaction(async (tx) => {
      const thumb = await this.put(tx, bytes);
      await tx.query(
        `UPDATE screen_versions SET thumb_sha256 = $4
         WHERE screen_id = $1 AND number = $2 AND shot_sha256 = $3`,
        [state.screen_id, number, shot, thumb],
      );
    });
  }
}
