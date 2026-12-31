import { z } from "zod";
import { ScreenPartPins } from "@polen/shared";
import type { Sql } from "@polen/service";
import { appendAudit } from "./audit.ts";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { DriveFailure } from "./items.ts";
import { openFile, storeHtml, touchFile } from "./screens.ts";

export type PartUsageRow = {
  screen: string;
  number: number;
  name: string;
  version: number;
  official: boolean;
  follows: boolean;
  shown: number;
  latest: number;
  outdated: boolean;
};

export type PartUsageSummary = { screens: number; following: number; official: number; outdated: number };

export type LinkedCopies = {
  part: string;
  dryRun: boolean;
  screens: number;
  linked: { screen: string; number: number; version: number; official: boolean; copies: number; pinned: number }[];
};

const minimumCopyChars = 40;

const UsageVersionRow = z.object({
  screen_id: z.string(),
  key: z.string(),
  number: z.coerce.number().int(),
  name: z.string(),
  official_version: z.coerce.number().int().nullable(),
  latest_version: z.coerce.number().int(),
  version: z.coerce.number().int(),
  parts: ScreenPartPins,
  kept_parts: ScreenPartPins,
  html_sha256: z.string(),
});
type UsageVersionRow = z.infer<typeof UsageVersionRow>;

const PartLatestRow = z.object({ name: z.string(), latest: z.coerce.number().int() });
const PartVersionRow = z.object({ number: z.coerce.number().int(), html_sha256: z.string() });

async function currentVersions(sql: Sql, fileId: string, lock = false): Promise<UsageVersionRow[]> {
  const result = await sql.query(
    `SELECT s.id AS screen_id, s.key, s.number, s.name, s.official_version, s.latest_version,
            v.number AS version, v.parts, v.kept_parts, v.html_sha256
     FROM screens s JOIN screen_versions v
       ON v.screen_id = s.id AND (v.number = s.official_version OR v.number = s.latest_version)
     WHERE s.file_id = $1 AND s.archived_at IS NULL
     ORDER BY s.number, v.number${lock ? " FOR UPDATE OF v" : ""}`,
    [fileId],
  );
  return result.rows.map((raw) => UsageVersionRow.parse(raw));
}

async function latestParts(sql: Sql, fileId: string): Promise<Map<string, number>> {
  const result = await sql.query(
    "SELECT name, max(number) AS latest FROM screen_parts WHERE file_id = $1 GROUP BY name",
    [fileId],
  );
  return new Map(result.rows.map((raw) => PartLatestRow.parse(raw)).map((row) => [row.name, row.latest]));
}

function usageOf(rows: readonly UsageVersionRow[], latest: ReadonlyMap<string, number>): Map<string, PartUsageRow[]> {
  const usage = new Map<string, PartUsageRow[]>();
  for (const row of rows) {
    const follows = row.version === row.latest_version && row.official_version !== row.version;
    const official = row.official_version === row.version;
    for (const [name, pinned] of Object.entries(row.parts)) {
      const newest = latest.get(name);
      if (newest === undefined) continue;
      const shown = follows ? newest : pinned;
      const outdated = official && shown < newest && !((row.kept_parts[name] ?? 0) >= newest);
      const list = usage.get(name) ?? [];
      list.push({
        screen: row.key,
        number: row.number,
        name: row.name,
        version: row.version,
        official,
        follows,
        shown,
        latest: newest,
        outdated,
      });
      usage.set(name, list);
    }
  }
  return usage;
}

export function summarizeUsage(rows: readonly PartUsageRow[] = []): PartUsageSummary {
  return {
    screens: new Set(rows.map((row) => row.screen)).size,
    following: rows.filter((row) => row.follows).length,
    official: rows.filter((row) => row.official).length,
    outdated: rows.filter((row) => row.outdated).length,
  };
}

export async function partUsageOfFile(sql: Sql, fileId: string): Promise<Map<string, PartUsageRow[]>> {
  const [rows, latest] = await Promise.all([currentVersions(sql, fileId), latestParts(sql, fileId)]);
  return usageOf(rows, latest);
}

export async function partUsage(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
): Promise<{ parts: Record<string, { usage: PartUsageRow[] } & PartUsageSummary> }> {
  const { fileId } = await openFile(sql, caller, itemId, "read");
  const usage = await partUsageOfFile(sql, fileId);
  return {
    parts: Object.fromEntries(
      [...usage.entries()].map(([name, rows]) => [name, { usage: rows, ...summarizeUsage(rows) }]),
    ),
  };
}

export function outdatedScreens(
  usage: ReadonlyMap<string, readonly PartUsageRow[]>,
): Record<string, { part: string; shown: number; latest: number }[]> {
  const outdated: Record<string, { part: string; shown: number; latest: number }[]> = {};
  for (const [part, rows] of usage) {
    for (const row of rows) {
      if (row.outdated) (outdated[row.screen] ??= []).push({ part, shown: row.shown, latest: row.latest });
    }
  }
  return outdated;
}

async function officialRow(tx: Sql, fileId: string, key: string): Promise<UsageVersionRow> {
  const row = (await currentVersions(tx, fileId, true)).find(
    (entry) => entry.key === key && entry.official_version === entry.version,
  );
  if (!row) throw new DriveFailure("invalid", 400);
  return row;
}

export async function updateOfficialParts(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  key: string,
  reason: string | undefined,
): Promise<{ screen: string; version: number; changed: { part: string; from: number; to: number }[] }> {
  return sql.transaction(async (tx) => {
    const { fileId } = await openFile(tx, caller, itemId, "write");
    const row = await officialRow(tx, fileId, key);
    const latest = await latestParts(tx, fileId);
    const changed = Object.entries(row.parts).flatMap(([part, from]) => {
      const to = latest.get(part);
      return to !== undefined && to !== from ? [{ part, from, to }] : [];
    });
    if (changed.length === 0) return { screen: key, version: row.version, changed };
    const parts = { ...row.parts, ...Object.fromEntries(changed.map((entry) => [entry.part, entry.to])) };
    const kept = Object.fromEntries(
      Object.entries(row.kept_parts).filter(([part]) => !changed.some((entry) => entry.part === part)),
    );
    await tx.query("UPDATE screen_versions SET parts = $3, kept_parts = $4 WHERE screen_id = $1 AND number = $2", [
      row.screen_id,
      row.version,
      JSON.stringify(parts),
      JSON.stringify(kept),
    ]);
    await touchFile(tx, fileId);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "screen.parts_updated",
      itemId: fileId,
      details: { screen: key, version: row.version, parts: changed.length, ...(reason ? { reason } : {}) },
    });
    return { screen: key, version: row.version, changed };
  });
}

export async function keepOfficialParts(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  key: string,
): Promise<{ screen: string; version: number; kept: Record<string, number> }> {
  return sql.transaction(async (tx) => {
    const { fileId } = await openFile(tx, caller, itemId, "write");
    const row = await officialRow(tx, fileId, key);
    const latest = await latestParts(tx, fileId);
    const kept = Object.fromEntries(
      Object.keys(row.parts).flatMap((part) => {
        const newest = latest.get(part);
        return newest !== undefined && newest !== row.parts[part] ? [[part, newest]] : [];
      }),
    );
    if (Object.keys(kept).length === 0) return { screen: key, version: row.version, kept };
    await tx.query("UPDATE screen_versions SET kept_parts = $3 WHERE screen_id = $1 AND number = $2", [
      row.screen_id,
      row.version,
      JSON.stringify({ ...row.kept_parts, ...kept }),
    ]);
    await touchFile(tx, fileId);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "screen.parts_kept",
      itemId: fileId,
      details: { screen: key, version: row.version, parts: Object.keys(kept).length },
    });
    return { screen: key, version: row.version, kept };
  });
}

async function readText(store: BlobStore, sha256: string): Promise<string> {
  const blob = await store.get(sha256);
  if (!blob) throw new DriveFailure("not_found", 404);
  return new Response(blob.body).text();
}

export function partTag(name: string): string {
  return `<sb-part name="${name}"></sb-part>`;
}

export async function linkPartCopies(
  sql: Sql,
  store: BlobStore,
  caller: DriveCaller,
  itemId: string,
  part: string,
  dryRun: boolean,
): Promise<LinkedCopies> {
  return sql.transaction(async (tx) => {
    const { fileId } = await openFile(tx, caller, itemId, dryRun ? "read" : "write");
    const versions = (
      await tx.query("SELECT number, html_sha256 FROM screen_parts WHERE file_id = $1 AND name = $2", [fileId, part])
    ).rows.map((raw) => PartVersionRow.parse(raw));
    if (versions.length === 0) throw new DriveFailure("not_found", 404);
    const candidates = (
      await Promise.all(
        versions.map(async (entry) => ({ number: entry.number, html: await readText(store, entry.html_sha256) })),
      )
    )
      .filter((entry) => entry.html.trim().length >= minimumCopyChars)
      .sort((a, b) => b.html.length - a.html.length);
    const linked: LinkedCopies["linked"] = [];
    for (const row of await currentVersions(tx, fileId, !dryRun)) {
      let source = await readText(store, row.html_sha256);
      let copies = 0;
      let pinned: number | null = null;
      for (const candidate of candidates) {
        const pieces = source.split(candidate.html);
        if (pieces.length < 2) continue;
        copies += pieces.length - 1;
        pinned ??= candidate.number;
        source = pieces.join(partTag(part));
      }
      if (copies === 0 || pinned === null) continue;
      linked.push({
        screen: row.key,
        number: row.number,
        version: row.version,
        official: row.official_version === row.version,
        copies,
        pinned,
      });
      if (dryRun) continue;
      const html = await storeHtml(tx, store, caller, source);
      await tx.query(
        `UPDATE screen_versions SET html_sha256 = $3, parts = $4, shot_key = NULL
         WHERE screen_id = $1 AND number = $2`,
        [row.screen_id, row.version, html, JSON.stringify({ ...row.parts, [part]: pinned })],
      );
    }
    if (!dryRun && linked.length > 0) {
      await touchFile(tx, fileId);
      await appendAudit(tx, {
        actorId: caller.personId,
        deviceId: caller.deviceId,
        action: "screen.parts_linked",
        itemId: fileId,
        details: { part, screens: new Set(linked.map((entry) => entry.screen)).size },
      });
    }
    return { part, dryRun, screens: new Set(linked.map((entry) => entry.screen)).size, linked };
  });
}
