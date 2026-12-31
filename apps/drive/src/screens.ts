import { createHash } from "node:crypto";
import { z } from "zod";
import {
  DriveItemStatus,
  DriveStatusLabel,
  ScreenKey,
  ScreenPartPins,
  canDo,
  maxScreenProposals,
  defaultScreenSize,
  maxScreenVersionList,
  maxScreensPerFile,
  screenKeyOf,
  screenPartNames,
  type ApproveProposalBody,
  type ArrangeScreensBody,
  type CreateProposalBody,
  type CreateScreenBody,
  type CreateScreensFileBody,
  type DriveAction,
  type DriveBlobRef,
  type DriveVersionMadeBy,
  type ScreenDetail,
  type ScreenProposalList,
  type ScreenProposalSummary,
  type ScreenSection,
  type ScreenSummary,
  type ScreenVersionInput,
  type ScreensFile,
  type UpdateScreenBody,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import { appendAudit } from "./audit.ts";
import { newDriveId, type DriveCaller } from "./auth.ts";
import type { BlobStore, StoredBlob } from "./blob-store.ts";
import { lockBlob } from "./blobs.ts";
import { DriveFailure, accessOf, getItem, insertItem, requireAccess, screensReadOnly, type ItemRow } from "./items.ts";
import { latestPartPins } from "./screen-pins.ts";
import { applyStatus } from "./statuses.ts";

const FileRow = z.object({
  item_id: z.string(),
  proposal_of: z.string().nullable(),
  head_html: z.string(),
  sections: z.array(z.object({ key: z.string(), name: z.string() })),
  next_number: z.coerce.number().int(),
  proposal_key: z.string().nullable().optional(),
});
type FileRow = z.infer<typeof FileRow>;

const ScreenRow = z.object({
  id: z.string(),
  file_id: z.string(),
  key: z.string(),
  number: z.coerce.number().int(),
  name: z.string(),
  section: z.string(),
  position: z.coerce.number(),
  route: z.string().nullable(),
  variant_of: z.string().nullable(),
  replaces: z.string().nullable(),
  official_version: z.coerce.number().int().nullable(),
  latest_version: z.coerce.number().int(),
  born_in: z.string().nullable(),
  archived_at: z.coerce.date().nullable(),
  archived_by: z.string().nullable(),
  archived_by_name: z.string().nullable().optional(),
  archived_reason: z.string().nullable(),
  replaced_by: z.string().nullable(),
  updated_at: z.coerce.date(),
});
type ScreenRow = z.infer<typeof ScreenRow>;

const VersionRow = z.object({
  number: z.coerce.number().int(),
  proposal_id: z.string().nullable(),
  html_sha256: z.string(),
  shot_sha256: z.string().nullable(),
  width: z.coerce.number().int(),
  height: z.coerce.number().int(),
  parts: ScreenPartPins,
  author_id: z.string(),
  author_name: z.string().nullable(),
  made_by: z.enum(["person", "ai"]),
  made_by_model: z.string().nullable(),
  created_at: z.coerce.date(),
});

const selectScreen = `
  SELECT s.*, (SELECT COALESCE(p.name, p.email) FROM people p WHERE p.id = s.archived_by) AS archived_by_name
  FROM screens s`;

type OpenedProposal = { id: string; key: string; status: DriveItemStatus | null };

export type OpenedFile = { item: ItemRow; file: FileRow; fileId: string; proposal: OpenedProposal | null };

async function loadFileRow(sql: Sql, itemId: string, lock: boolean): Promise<FileRow> {
  const result = await sql.query(`SELECT * FROM screens_files WHERE item_id = $1${lock ? " FOR UPDATE" : ""}`, [
    itemId,
  ]);
  if (!result.rows[0]) throw new DriveFailure("not_found", 404);
  return FileRow.parse(result.rows[0]);
}

export async function openFile(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  action: DriveAction,
): Promise<OpenedFile> {
  const item = await requireAccess(sql, caller, itemId, action);
  if (item.kind !== "screens") throw new DriveFailure("invalid", 400);
  const lock = action !== "read" && action !== "comment";
  const own = await loadFileRow(sql, itemId, false);
  if (own.proposal_of === null) {
    return { item, file: lock ? await loadFileRow(sql, itemId, true) : own, fileId: itemId, proposal: null };
  }
  const file = await loadFileRow(sql, own.proposal_of, lock);
  return {
    item,
    file,
    fileId: own.proposal_of,
    proposal: { id: itemId, key: own.proposal_key ?? itemId, status: item.status ?? null },
  };
}

function requireOfficial(opened: OpenedFile): void {
  if (opened.proposal !== null) throw new DriveFailure("invalid", 400);
}

function requireDrawable(opened: OpenedFile): void {
  const status = opened.proposal?.status;
  if (status === "delivered" || status === "closed") throw new DriveFailure("proposal_closed", 409);
}

function madeByColumns(madeBy: DriveVersionMadeBy | undefined): [string, string | null] {
  return madeBy?.type === "ai" ? ["ai", madeBy.model] : ["person", null];
}

export async function touchFile(tx: Sql, fileId: string): Promise<void> {
  await tx.query("UPDATE items SET updated_at = now() WHERE id = $1", [fileId]);
}

const UploadedRow = z.object({ size: z.coerce.number().int() });

export async function uploadedHtml(
  sql: Sql,
  store: BlobStore,
  caller: DriveCaller,
  ref: { sha256: string; size: number },
): Promise<string> {
  const found = await sql.query(
    `SELECT b.size FROM blobs b
     WHERE b.sha256 = $1 AND EXISTS (SELECT 1 FROM blob_uploads u WHERE u.sha256 = b.sha256 AND u.person_id = $2)`,
    [ref.sha256, caller.personId],
  );
  const row = found.rows[0] ? UploadedRow.parse(found.rows[0]) : null;
  if (!row) throw new DriveFailure("blob_missing", 400);
  if (row.size !== ref.size) throw new DriveFailure("invalid", 400);
  const blob = await store.get(ref.sha256);
  if (!blob) throw new DriveFailure("blob_missing", 400);
  let html: string;
  try {
    html = new TextDecoder("utf-8", { fatal: true }).decode(await new Response(blob.body).arrayBuffer());
  } catch {
    throw new DriveFailure("invalid", 400);
  }
  if (html.trim().length === 0) throw new DriveFailure("invalid", 400);
  return html;
}

export async function withHtml<
  T extends { html?: string | undefined; htmlBlob?: { sha256: string; size: number } | undefined },
>(sql: Sql, store: BlobStore, caller: DriveCaller, input: T): Promise<Omit<T, "html" | "htmlBlob"> & { html: string }> {
  const { html, htmlBlob, ...rest } = input;
  if (html !== undefined) return { ...rest, html };
  if (!htmlBlob) throw new DriveFailure("invalid", 400);
  return { ...rest, html: await uploadedHtml(sql, store, caller, htmlBlob) };
}

export async function storeHtml(tx: Sql, store: BlobStore, caller: DriveCaller, html: string): Promise<string> {
  const bytes = new TextEncoder().encode(html);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await lockBlob(tx, sha256);
  const known = await tx.query("SELECT 1 FROM blobs WHERE sha256 = $1", [sha256]);
  if (known.rows.length === 0) {
    await store.put(sha256, bytes);
    await tx.query("INSERT INTO blobs (sha256, size) VALUES ($1, $2)", [sha256, bytes.byteLength]);
  }
  await tx.query(
    `INSERT INTO blob_uploads (sha256, person_id) VALUES ($1, $2)
     ON CONFLICT (sha256, person_id) DO UPDATE SET created_at = now()`,
    [sha256, caller.personId],
  );
  return sha256;
}

async function checkShot(tx: Sql, caller: DriveCaller, fileId: string, shot: DriveBlobRef): Promise<string> {
  if (shot.mediaType !== "image/png" && shot.mediaType !== "image/webp" && shot.mediaType !== "image/jpeg") {
    throw new DriveFailure("invalid", 400);
  }
  const result = await tx.query(
    `SELECT b.size FROM blobs b
     WHERE b.sha256 = $1 AND (
       EXISTS (SELECT 1 FROM blob_uploads u WHERE u.sha256 = b.sha256 AND u.person_id = $2)
       OR EXISTS (SELECT 1 FROM screen_versions v JOIN screens s ON s.id = v.screen_id
                  WHERE s.file_id = $3 AND v.shot_sha256 = b.sha256))`,
    [shot.sha256, caller.personId, fileId],
  );
  const row = result.rows[0] as { size: unknown } | undefined;
  if (!row) throw new DriveFailure("blob_missing", 400);
  if (Number(row.size) !== shot.size) throw new DriveFailure("invalid", 400);
  return shot.sha256;
}

function toSummary(row: ScreenRow): ScreenSummary {
  return {
    key: row.key,
    number: row.number,
    name: row.name,
    section: row.section,
    route: row.route,
    variantOf: row.variant_of,
    replaces: row.replaces,
    officialVersion: row.official_version,
    latestVersion: row.latest_version,
    bornIn: row.born_in,
    archived: row.archived_at
      ? {
          by: row.archived_by ? { id: row.archived_by, name: row.archived_by_name ?? "" } : null,
          at: row.archived_at.toISOString(),
          reason: row.archived_reason,
          replacedBy: row.replaced_by,
        }
      : null,
    updatedAt: row.updated_at.toISOString(),
  };
}

async function loadScreen(sql: Sql, fileId: string, key: string, lock = false): Promise<ScreenRow> {
  if (!ScreenKey.safeParse(key).success) throw new DriveFailure("not_found", 404);
  const result = await sql.query(
    lock
      ? "SELECT *, NULL AS archived_by_name FROM screens WHERE file_id = $1 AND key = $2 FOR UPDATE"
      : `${selectScreen} WHERE s.file_id = $1 AND s.key = $2`,
    [fileId, key],
  );
  if (!result.rows[0]) throw new DriveFailure("not_found", 404);
  return ScreenRow.parse(result.rows[0]);
}

async function listScreenRows(sql: Sql, fileId: string): Promise<ScreenRow[]> {
  const result = await sql.query(`${selectScreen} WHERE s.file_id = $1 ORDER BY s.position, s.number`, [fileId]);
  return result.rows.map((raw) => ScreenRow.parse(raw));
}

function sectionsWithScreens(file: FileRow, rows: ScreenRow[]): ScreensFile["sections"] {
  const known = new Set(file.sections.map((section) => section.key));
  const sections = [
    ...file.sections,
    ...[...new Set(rows.map((row) => row.section))].filter((key) => !known.has(key)).map((key) => ({ key, name: key })),
  ];
  return sections.map((section) => ({
    key: section.key,
    name: section.name,
    screens: rows.filter((row) => row.section === section.key).map((row) => row.key),
  }));
}

export async function createScreensFile(
  sql: Sql,
  caller: DriveCaller,
  input: CreateScreensFileBody,
): Promise<ScreensFile> {
  const id = await sql.transaction(async (tx) => {
    if (await screensReadOnly(tx)) throw new DriveFailure("read_only", 409);
    const source = input.copyFrom ? await openFile(tx, caller, input.copyFrom, "read") : null;
    const created = await insertItem(tx, caller, { kind: "screens", title: input.title, parentId: input.parentId });
    await tx.query("INSERT INTO screens_files (item_id, head_html, sections) VALUES ($1, $2, $3)", [
      created,
      input.headHtml ?? source?.file.head_html ?? "",
      JSON.stringify(source?.file.sections ?? []),
    ]);
    if (source) {
      await tx.query(
        `INSERT INTO screen_parts (file_id, name, number, html_sha256, author_id)
         SELECT DISTINCT ON (name) $1, name, 1, html_sha256, $3 FROM screen_parts
         WHERE file_id = $2 ORDER BY name, number DESC`,
        [created, source.fileId, caller.personId],
      );
    }
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "item.created",
      itemId: created,
      details: source ? { kind: "screens", copiedFrom: source.fileId } : { kind: "screens" },
    });
    return created;
  });
  return getScreensFile(sql, caller, id);
}

const ProposalRow = z.object({
  id: z.string(),
  title: z.string(),
  status: DriveItemStatus.nullable(),
  status_label: DriveStatusLabel.nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  owner_id: z.string().nullable(),
  owner_name: z.string().nullable(),
  proposal_key: z.string(),
  screens: z.coerce.number().int(),
  approved: z.coerce.number().int(),
});

async function proposalSummaries(sql: Sql, fileId: string, onlyId?: string): Promise<ScreenProposalSummary[]> {
  const result = await sql.query(
    `SELECT i.id, i.title, i.status, i.status_label, i.created_at, i.updated_at, i.owner_id,
       (SELECT COALESCE(p.name, p.email) FROM people p WHERE p.id = i.owner_id) AS owner_name, f.proposal_key,
       (SELECT count(DISTINCT v.screen_id) FROM screen_versions v WHERE v.proposal_id = i.id) AS screens,
       (SELECT count(*) FROM screen_approvals a WHERE a.proposal_id = i.id) AS approved
     FROM screens_files f JOIN items i ON i.id = f.item_id
     WHERE f.proposal_of = $1 AND i.trashed_at IS NULL AND ($2::text IS NULL OR i.id = $2)
     ORDER BY i.created_at DESC, i.id
     LIMIT $3`,
    [fileId, onlyId ?? null, maxScreenProposals],
  );
  return result.rows.map((raw) => {
    const row = ProposalRow.parse(raw);
    return {
      id: row.id,
      key: row.proposal_key,
      title: row.title,
      status: row.status ?? "draft",
      statusLabel: row.status_label ?? row.status ?? "draft",
      createdBy: row.owner_id ? { id: row.owner_id, name: row.owner_name ?? "" } : null,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      screens: row.screens,
      approved: row.approved,
    };
  });
}

function isOpen(proposal: ScreenProposalSummary): boolean {
  return proposal.status !== "delivered" && proposal.status !== "closed";
}

export async function getScreensFile(sql: Sql, caller: DriveCaller, itemId: string): Promise<ScreensFile> {
  const { item, file, fileId, proposal } = await openFile(sql, caller, itemId, "read");
  const all = await listScreenRows(sql, fileId);
  const rows = all.filter((row) => row.born_in === null || row.born_in === proposal?.id);
  const proposals = await proposalSummaries(sql, fileId);
  const drawn = new Map<string, number>();
  const approved = new Map<string, number>();
  if (proposal) {
    const versions = await sql.query<{ screen_id: string; number: number }>(
      "SELECT screen_id, max(number) AS number FROM screen_versions WHERE proposal_id = $1 GROUP BY screen_id",
      [proposal.id],
    );
    for (const row of versions.rows) drawn.set(row.screen_id, Number(row.number));
    const approvals = await sql.query<{ screen_id: string; version: number }>(
      "SELECT screen_id, version FROM screen_approvals WHERE proposal_id = $1",
      [proposal.id],
    );
    for (const row of approvals.rows) approved.set(row.screen_id, Number(row.version));
  }
  return {
    item: await getItem(sql, caller, itemId),
    fileId,
    proposal: proposal ? (proposals.find((entry) => entry.id === proposal.id) ?? null) : null,
    openProposals: proposals.filter(isOpen),
    headHtml: file.head_html,
    sections: sectionsWithScreens(file, rows),
    screens: rows.map((row) =>
      proposal
        ? {
            ...toSummary(row),
            proposalVersion: drawn.get(row.id) ?? null,
            approvedInProposal: approved.get(row.id) ?? null,
          }
        : toSummary(row),
    ),
    canDraw:
      canDo(accessOf(item), "write", item.kind) && proposal?.status !== "delivered" && proposal?.status !== "closed",
  };
}

export async function listProposals(sql: Sql, caller: DriveCaller, fileId: string): Promise<ScreenProposalList> {
  const opened = await openFile(sql, caller, fileId, "read");
  requireOfficial(opened);
  return { proposals: await proposalSummaries(sql, fileId) };
}

export async function createProposal(
  sql: Sql,
  caller: DriveCaller,
  fileId: string,
  input: CreateProposalBody,
): Promise<ScreensFile> {
  const id = await sql.transaction(async (tx) => {
    const opened = await openFile(tx, caller, fileId, "write");
    requireOfficial(opened);
    const base = input.key ?? (screenKeyOf(input.title).slice(0, 100).replace(/-+$/g, "") || "proposal");
    const taken = await tx.query<{ proposal_key: string }>(
      "SELECT proposal_key FROM screens_files WHERE proposal_of = $1 AND (proposal_key = $2 OR proposal_key LIKE $2 || '-%')",
      [fileId, base],
    );
    const used = new Set(taken.rows.map((row) => row.proposal_key));
    if (input.key !== undefined && used.has(base)) throw new DriveFailure("invalid", 400);
    let key = base;
    for (let suffix = 2; used.has(key); suffix += 1) key = `${base}-${suffix}`;
    const created = await insertItem(tx, caller, {
      kind: "screens",
      title: input.title,
      parentId: fileId,
      parentKind: "screens",
    });
    await tx.query("INSERT INTO screens_files (item_id, proposal_of, proposal_key) VALUES ($1, $2, $3)", [
      created,
      fileId,
      key,
    ]);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "item.created",
      itemId: created,
      details: { kind: "screens", proposalOf: fileId, proposal: key },
    });
    await applyStatus(tx, caller, { id: created, kind: "screens" }, "draft", false);
    await touchFile(tx, fileId);
    return created;
  });
  return getScreensFile(sql, caller, id);
}

export async function setScreensHead(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  headHtml: string,
): Promise<ScreensFile> {
  await sql.transaction(async (tx) => {
    requireOfficial(await openFile(tx, caller, itemId, "write"));
    await tx.query("UPDATE screens_files SET head_html = $2 WHERE item_id = $1", [itemId, headHtml]);
    await touchFile(tx, itemId);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "screens.head_changed",
      itemId,
      details: {},
    });
  });
  return getScreensFile(sql, caller, itemId);
}

async function ensureSection(tx: Sql, file: FileRow, name: string): Promise<string> {
  const key = screenKeyOf(name);
  if (!key) throw new DriveFailure("invalid", 400);
  if (!file.sections.some((section) => section.key === key)) {
    file.sections.push({ key, name });
    await tx.query("UPDATE screens_files SET sections = $2 WHERE item_id = $1", [
      file.item_id,
      JSON.stringify(file.sections),
    ]);
  }
  return key;
}

async function positionFor(tx: Sql, fileId: string, section: string, after: string | undefined): Promise<number> {
  const bounds = await tx.query<{ low: number | null; high: number | null }>(
    "SELECT min(position) AS low, max(position) AS high FROM screens WHERE file_id = $1 AND section = $2",
    [fileId, section],
  );
  const low = bounds.rows[0]?.low === null || bounds.rows[0]?.low === undefined ? null : Number(bounds.rows[0].low);
  const high = bounds.rows[0]?.high === null || bounds.rows[0]?.high === undefined ? null : Number(bounds.rows[0].high);
  if (low === null || high === null) return 1;
  if (after === "start") return low - 1;
  if (after === undefined) return high + 1;
  const anchor = await tx.query<{ position: number }>(
    "SELECT position FROM screens WHERE file_id = $1 AND section = $2 AND key = $3",
    [fileId, section, after],
  );
  if (!anchor.rows[0]) return high + 1;
  const at = Number(anchor.rows[0].position);
  const next = await tx.query<{ position: number | null }>(
    "SELECT min(position) AS position FROM screens WHERE file_id = $1 AND section = $2 AND position > $3",
    [fileId, section, at],
  );
  const following = next.rows[0]?.position;
  return following === null || following === undefined ? at + 1 : (at + Number(following)) / 2;
}

async function rootOf(tx: Sql, fileId: string, key: string): Promise<ScreenRow> {
  let row = await loadScreen(tx, fileId, key);
  const seen = new Set([row.key]);
  while (row.variant_of !== null && !seen.has(row.variant_of)) {
    seen.add(row.variant_of);
    row = await loadScreen(tx, fileId, row.variant_of);
  }
  return row;
}

async function insertVersion(
  tx: Sql,
  store: BlobStore,
  caller: DriveCaller,
  screen: { id: string; fileId: string },
  number: number,
  input: ScreenVersionInput,
  size: { width: number; height: number },
  proposalId: string | null,
): Promise<void> {
  const html = await storeHtml(tx, store, caller, input.html);
  const shot = input.shot ? await checkShot(tx, caller, screen.fileId, input.shot) : null;
  const parts = input.parts ?? (await latestPartPins(tx, screen.fileId, screenPartNames(input.html)));
  await tx.query(
    `INSERT INTO screen_versions
       (screen_id, number, proposal_id, html_sha256, shot_sha256, width, height, parts, author_id, made_by, made_by_model)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      screen.id,
      number,
      proposalId,
      html,
      shot,
      input.width ?? size.width,
      input.height ?? size.height,
      JSON.stringify(parts),
      caller.personId,
      ...madeByColumns(input.madeBy),
    ],
  );
}

const AmendedRow = z.object({ proposal_id: z.string().nullable() });

async function amendLatest(
  tx: Sql,
  store: BlobStore,
  caller: DriveCaller,
  target: { id: string; key: string; fileId: string; proposalId: string | null },
  screen: { latest_version: number; official_version: number | null },
  input: ScreenVersionInput,
): Promise<void> {
  const number = screen.latest_version;
  const found = await tx.query("SELECT proposal_id FROM screen_versions WHERE screen_id = $1 AND number = $2", [
    target.id,
    number,
  ]);
  const last = found.rows[0] ? AmendedRow.parse(found.rows[0]) : null;
  if (!last || last.proposal_id !== target.proposalId || screen.official_version === number) {
    throw new DriveFailure("invalid", 400);
  }
  const talked = await tx.query(
    `SELECT 1 FROM comments
     WHERE item_id = ANY($1::text[]) AND kind = 'comment' AND deleted_at IS NULL
       AND anchor->>'screen' = $2 AND anchor->>'version' = $3
     LIMIT 1`,
    [[target.fileId, ...(target.proposalId ? [target.proposalId] : [])], target.key, String(number)],
  );
  if (talked.rows.length > 0) throw new DriveFailure("version_conflict", 409);
  const html = await storeHtml(tx, store, caller, input.html);
  const parts = input.parts ?? (await latestPartPins(tx, target.fileId, screenPartNames(input.html)));
  await tx.query(
    `UPDATE screen_versions SET html_sha256 = $3, parts = $4, width = COALESCE($5, width), height = COALESCE($6, height),
       shot_sha256 = NULL, thumb_sha256 = NULL, shot_key = NULL, author_id = $7, made_by = $8, made_by_model = $9,
       created_at = now()
     WHERE screen_id = $1 AND number = $2`,
    [
      target.id,
      number,
      html,
      JSON.stringify(parts),
      input.width ?? null,
      input.height ?? null,
      caller.personId,
      ...madeByColumns(input.madeBy),
    ],
  );
  await appendAudit(tx, {
    actorId: caller.personId,
    deviceId: caller.deviceId,
    action: "screen.amended",
    itemId: target.proposalId ?? target.fileId,
    details: { screen: target.key, version: number },
  });
}

export async function createScreen(
  sql: Sql,
  store: BlobStore,
  caller: DriveCaller,
  itemId: string,
  input: CreateScreenBody,
): Promise<ScreenDetail> {
  const key = await sql.transaction(async (tx) => {
    const opened = await openFile(tx, caller, itemId, "write");
    requireDrawable(opened);
    const { file, fileId } = opened;
    const proposalId = opened.proposal?.id ?? null;
    const count = await tx.query<{ count: number }>("SELECT count(*) AS count FROM screens WHERE file_id = $1", [
      fileId,
    ]);
    if (Number(count.rows[0]?.count ?? 0) >= maxScreensPerFile) throw new DriveFailure("storage_full", 413);
    const screenKey = input.key ?? screenKeyOf(input.name);
    if (!ScreenKey.safeParse(screenKey).success) throw new DriveFailure("invalid", 400);
    const taken = await tx.query("SELECT 1 FROM screens WHERE file_id = $1 AND key = $2", [fileId, screenKey]);
    if (taken.rows.length > 0) throw new DriveFailure("invalid", 400);
    const base = input.variantOf === undefined ? null : await rootOf(tx, fileId, input.variantOf);
    if (input.replaces !== undefined) await loadScreen(tx, fileId, input.replaces);
    const section = base ? base.section : await ensureSection(tx, file, input.section);
    const after = input.after ?? (base ? base.key : input.replaces);
    const position = await positionFor(tx, fileId, section, after);
    const id = newDriveId();
    await tx.query(
      `INSERT INTO screens (id, file_id, key, number, name, section, position, route, variant_of, replaces, latest_version, born_in, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11, $12)`,
      [
        id,
        fileId,
        screenKey,
        file.next_number,
        input.name,
        section,
        position,
        input.route ?? null,
        base?.key ?? null,
        input.replaces ?? null,
        proposalId,
        caller.personId,
      ],
    );
    await tx.query("UPDATE screens_files SET next_number = next_number + 1 WHERE item_id = $1", [fileId]);
    await insertVersion(tx, store, caller, { id, fileId }, 1, input, defaultScreenSize, proposalId);
    await touchFile(tx, fileId);
    if (proposalId) await touchFile(tx, proposalId);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "screen.created",
      itemId,
      details: { screen: screenKey, number: file.next_number },
    });
    return screenKey;
  });
  return getScreen(sql, caller, itemId, key);
}

export async function addScreenVersion(
  sql: Sql,
  store: BlobStore,
  caller: DriveCaller,
  itemId: string,
  key: string,
  input: ScreenVersionInput,
): Promise<ScreenDetail> {
  await sql.transaction(async (tx) => {
    const opened = await openFile(tx, caller, itemId, "write");
    requireDrawable(opened);
    const { fileId } = opened;
    const proposalId = opened.proposal?.id ?? null;
    const screen = await loadScreen(tx, fileId, key, true);
    if (input.amend) {
      await amendLatest(tx, store, caller, { id: screen.id, key, fileId, proposalId }, screen, input);
      await touchFile(tx, fileId);
      if (proposalId) await touchFile(tx, proposalId);
      return;
    }
    const previous = await tx.query<{ width: number; height: number }>(
      "SELECT width, height FROM screen_versions WHERE screen_id = $1 AND number = $2",
      [screen.id, screen.latest_version],
    );
    const size = previous.rows[0]
      ? { width: Number(previous.rows[0].width), height: Number(previous.rows[0].height) }
      : defaultScreenSize;
    const next = screen.latest_version + 1;
    await insertVersion(tx, store, caller, { id: screen.id, fileId }, next, input, size, proposalId);
    await tx.query("UPDATE screens SET latest_version = $2, updated_at = now() WHERE id = $1", [screen.id, next]);
    await touchFile(tx, fileId);
    if (proposalId) await touchFile(tx, proposalId);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "screen.version_added",
      itemId,
      details: { screen: key, version: next },
    });
  });
  return getScreen(sql, caller, itemId, key);
}

export async function getScreen(sql: Sql, caller: DriveCaller, itemId: string, key: string): Promise<ScreenDetail> {
  const { fileId } = await openFile(sql, caller, itemId, "read");
  const screen = await loadScreen(sql, fileId, key);
  const versions = await sql.query(
    `SELECT v.*, COALESCE(v.legacy_author, (SELECT COALESCE(p.name, p.email) FROM people p WHERE p.id = v.author_id)) AS author_name
     FROM screen_versions v WHERE v.screen_id = $1 ORDER BY v.number DESC LIMIT $2`,
    [screen.id, maxScreenVersionList],
  );
  return {
    ...toSummary(screen),
    versions: versions.rows.map((raw) => {
      const row = VersionRow.parse(raw);
      return {
        number: row.number,
        proposalId: row.proposal_id,
        width: row.width,
        height: row.height,
        parts: row.parts,
        hasShot: row.shot_sha256 !== null,
        author: { id: row.author_id, name: row.author_name ?? "" },
        madeBy:
          row.made_by === "ai" && row.made_by_model ? { type: "ai", model: row.made_by_model } : { type: "person" },
        createdAt: row.created_at.toISOString(),
      };
    }),
  };
}

export type ScreenAsset = "html" | "shot";

export async function readScreenAsset(
  sql: Sql,
  store: BlobStore,
  caller: DriveCaller,
  itemId: string,
  key: string,
  version: number,
  asset: ScreenAsset,
): Promise<StoredBlob> {
  const { fileId } = await openFile(sql, caller, itemId, "read");
  const screen = await loadScreen(sql, fileId, key);
  const result = await sql.query<{ html_sha256: string; shot_sha256: string | null }>(
    "SELECT html_sha256, shot_sha256 FROM screen_versions WHERE screen_id = $1 AND number = $2",
    [screen.id, version],
  );
  const row = result.rows[0];
  const sha256 = asset === "html" ? row?.html_sha256 : row?.shot_sha256;
  if (!sha256) throw new DriveFailure("not_found", 404);
  const blob = await store.get(sha256);
  if (!blob) throw new DriveFailure("not_found", 404);
  return blob;
}

export async function updateScreen(
  sql: Sql,
  caller: DriveCaller,
  fileId: string,
  key: string,
  input: UpdateScreenBody,
): Promise<ScreenDetail> {
  await sql.transaction(async (tx) => {
    requireOfficial(await openFile(tx, caller, fileId, "write"));
    const screen = await loadScreen(tx, fileId, key, true);
    if (input.replaces) {
      if (input.replaces === key) throw new DriveFailure("invalid", 400);
      await loadScreen(tx, fileId, input.replaces);
    }
    await tx.query(
      `UPDATE screens SET name = COALESCE($2, name),
         route = CASE WHEN $3::boolean THEN $4 ELSE route END,
         replaces = CASE WHEN $5::boolean THEN $6 ELSE replaces END,
         updated_at = now()
       WHERE id = $1`,
      [
        screen.id,
        input.name ?? null,
        input.route !== undefined,
        input.route || null,
        input.replaces !== undefined,
        input.replaces || null,
      ],
    );
    await touchFile(tx, fileId);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "screen.updated",
      itemId: fileId,
      details: { screen: key },
    });
  });
  return getScreen(sql, caller, fileId, key);
}

async function retire(tx: Sql, caller: DriveCaller, fileId: string, key: string, replacedBy: string): Promise<void> {
  await tx.query(
    `UPDATE screens SET archived_at = now(), archived_by = $3, archived_reason = NULL, replaced_by = $4, updated_at = now()
     WHERE file_id = $1 AND key = $2 AND archived_at IS NULL`,
    [fileId, key, caller.personId, replacedBy],
  );
}

export async function setOfficialVersion(
  sql: Sql,
  caller: DriveCaller,
  fileId: string,
  key: string,
  input: { version: number; reason?: string | undefined },
): Promise<ScreenDetail> {
  await sql.transaction(async (tx) => {
    requireOfficial(await openFile(tx, caller, fileId, "write"));
    const screen = await loadScreen(tx, fileId, key, true);
    if (input.version > screen.latest_version) throw new DriveFailure("invalid", 400);
    await tx.query(
      `UPDATE screens SET official_version = $2, born_in = NULL, archived_at = NULL, archived_by = NULL,
         archived_reason = NULL, replaced_by = NULL, updated_at = now()
       WHERE id = $1`,
      [screen.id, input.version],
    );
    if (screen.replaces !== null) await retire(tx, caller, fileId, screen.replaces, key);
    await touchFile(tx, fileId);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "screen.official_set",
      itemId: fileId,
      details: {
        screen: key,
        version: input.version,
        ...(screen.official_version !== null ? { previous: screen.official_version } : {}),
        ...(input.reason ? { reason: input.reason } : {}),
        ...(screen.replaces !== null ? { retired: screen.replaces } : {}),
      },
    });
  });
  return getScreen(sql, caller, fileId, key);
}

export async function archiveScreen(
  sql: Sql,
  caller: DriveCaller,
  fileId: string,
  key: string,
  reason: string | undefined,
): Promise<ScreenDetail> {
  await sql.transaction(async (tx) => {
    requireOfficial(await openFile(tx, caller, fileId, "write"));
    const screen = await loadScreen(tx, fileId, key, true);
    if (screen.archived_at !== null) return;
    await tx.query(
      "UPDATE screens SET archived_at = now(), archived_by = $2, archived_reason = $3, updated_at = now() WHERE id = $1",
      [screen.id, caller.personId, reason ?? null],
    );
    await touchFile(tx, fileId);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "screen.archived",
      itemId: fileId,
      details: { screen: key, ...(reason ? { reason } : {}) },
    });
  });
  return getScreen(sql, caller, fileId, key);
}

export async function restoreScreen(sql: Sql, caller: DriveCaller, fileId: string, key: string): Promise<ScreenDetail> {
  await sql.transaction(async (tx) => {
    requireOfficial(await openFile(tx, caller, fileId, "write"));
    const screen = await loadScreen(tx, fileId, key, true);
    if (screen.archived_at === null) return;
    await tx.query(
      `UPDATE screens SET archived_at = NULL, archived_by = NULL, archived_reason = NULL, replaced_by = NULL,
         updated_at = now() WHERE id = $1`,
      [screen.id],
    );
    await touchFile(tx, fileId);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "screen.restored",
      itemId: fileId,
      details: { screen: key },
    });
  });
  return getScreen(sql, caller, fileId, key);
}

export async function arrangeScreens(
  sql: Sql,
  caller: DriveCaller,
  fileId: string,
  input: ArrangeScreensBody,
): Promise<ScreensFile> {
  await sql.transaction(async (tx) => {
    const opened = await openFile(tx, caller, fileId, "write");
    requireOfficial(opened);
    const { file } = opened;
    const rows = await listScreenRows(tx, fileId);
    const byKey = new Map(rows.map((row) => [row.key, row]));
    const listed = new Set<string>();
    const named: ScreenSection[] = [];
    for (const section of input.sections) {
      const key = section.key ?? screenKeyOf(section.name);
      if (!key || named.some((entry) => entry.key === key)) throw new DriveFailure("invalid", 400);
      named.push({ key, name: section.name });
      for (const screenKey of section.screens) {
        if (!byKey.has(screenKey) || listed.has(screenKey)) throw new DriveFailure("invalid", 400);
        listed.add(screenKey);
      }
    }
    const namedKeys = new Set(named.map((section) => section.key));
    const rest = file.sections.filter((section) => !namedKeys.has(section.key));
    const sections =
      named.length > 1
        ? [...named, ...rest]
        : file.sections.some((section) => section.key === named[0]?.key)
          ? file.sections.map((section) => named.find((entry) => entry.key === section.key) ?? section)
          : [...file.sections, ...named];
    await tx.query("UPDATE screens_files SET sections = $2 WHERE item_id = $1", [fileId, JSON.stringify(sections)]);
    for (const [index, section] of input.sections.entries()) {
      const key = named[index]?.key;
      if (!key) continue;
      const leftOver = rows.filter((row) => row.section === key && !listed.has(row.key)).map((row) => row.key);
      for (const [position, screenKey] of [...section.screens, ...leftOver].entries()) {
        await tx.query(
          "UPDATE screens SET section = $3, position = $4, updated_at = now() WHERE file_id = $1 AND key = $2",
          [fileId, screenKey, key, position + 1],
        );
      }
    }
    await tx.query(
      `UPDATE screens v SET section = b.section, updated_at = now()
       FROM screens b
       WHERE v.file_id = $1 AND b.file_id = $1 AND v.variant_of = b.key AND v.section <> b.section`,
      [fileId],
    );
    await touchFile(tx, fileId);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "screens.arranged",
      itemId: fileId,
      details: { sections: named.map((section) => section.key).join(",") },
    });
  });
  return getScreensFile(sql, caller, fileId);
}

async function openProposal(
  tx: Sql,
  caller: DriveCaller,
  proposalId: string,
): Promise<OpenedFile & { proposal: OpenedProposal }> {
  const opened = await openFile(tx, caller, proposalId, "write");
  if (opened.proposal === null) throw new DriveFailure("invalid", 400);
  if (opened.proposal.status === "closed") throw new DriveFailure("proposal_closed", 409);
  return { ...opened, proposal: opened.proposal };
}

const DrawnRow = z.object({
  id: z.string(),
  key: z.string(),
  replaces: z.string().nullable(),
  official_version: z.coerce.number().int().nullable(),
  version: z.coerce.number().int(),
  approved_version: z.coerce.number().int().nullable(),
});

async function drawnInProposal(tx: Sql, fileId: string, proposalId: string): Promise<z.infer<typeof DrawnRow>[]> {
  const result = await tx.query(
    `SELECT s.id, s.key, s.replaces, s.official_version, max(v.number) AS version,
       (SELECT a.version FROM screen_approvals a WHERE a.proposal_id = $2 AND a.screen_id = s.id) AS approved_version
     FROM screens s JOIN screen_versions v ON v.screen_id = s.id AND v.proposal_id = $2
     WHERE s.file_id = $1
     GROUP BY s.id
     ORDER BY s.number`,
    [fileId, proposalId],
  );
  return result.rows.map((raw) => DrawnRow.parse(raw));
}

export async function approveProposal(
  sql: Sql,
  caller: DriveCaller,
  proposalId: string,
  input: ApproveProposalBody,
): Promise<ScreensFile> {
  await sql.transaction(async (tx) => {
    const { fileId, proposal, item } = await openProposal(tx, caller, proposalId);
    const drawn = await drawnInProposal(tx, fileId, proposal.id);
    const targets = drawn.filter((row) => input.screen === undefined || row.key === input.screen);
    if (targets.length === 0) throw new DriveFailure("invalid", 400);
    const approving = new Set(targets.map((row) => row.key));
    let approvedNow = 0;
    for (const row of targets) {
      if (row.approved_version === row.version) continue;
      const retired = row.replaces !== null && !approving.has(row.replaces) ? row.replaces : null;
      await tx.query(
        `UPDATE screens SET official_version = $2, born_in = NULL, archived_at = NULL, archived_by = NULL,
           archived_reason = NULL, replaced_by = NULL, updated_at = now()
         WHERE id = $1`,
        [row.id, row.version],
      );
      if (retired !== null) await retire(tx, caller, fileId, retired, row.key);
      await tx.query(
        `INSERT INTO screen_approvals (proposal_id, screen_id, version, replaced_version, retired, approved_by, reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (proposal_id, screen_id) DO UPDATE SET version = EXCLUDED.version, approved_by = EXCLUDED.approved_by,
           approved_at = now(), reason = EXCLUDED.reason`,
        [proposal.id, row.id, row.version, row.official_version, retired, caller.personId, input.reason ?? null],
      );
      approvedNow += 1;
    }
    const settled = (await drawnInProposal(tx, fileId, proposal.id)).every(
      (row) => row.approved_version === row.version,
    );
    if (settled) await applyStatus(tx, caller, item, "delivered", false);
    await touchFile(tx, fileId);
    await touchFile(tx, proposal.id);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "proposal.approved",
      itemId: proposal.id,
      details: {
        proposal: proposal.key,
        screens: approvedNow,
        ...(input.screen ? { screen: input.screen } : {}),
        ...(input.reason ? { reason: input.reason } : {}),
        ...(settled ? { delivered: true } : {}),
      },
    });
  });
  return getScreensFile(sql, caller, proposalId);
}

const ApprovalRow = z.object({
  screen_id: z.string(),
  key: z.string(),
  version: z.coerce.number().int(),
  official_version: z.coerce.number().int().nullable(),
  replaced_version: z.coerce.number().int().nullable(),
  retired: z.string().nullable(),
});

export async function reopenProposal(
  sql: Sql,
  caller: DriveCaller,
  proposalId: string,
  input: ApproveProposalBody,
): Promise<ScreensFile> {
  await sql.transaction(async (tx) => {
    const { fileId, proposal, item } = await openProposal(tx, caller, proposalId);
    const approvals = (
      await tx.query(
        `SELECT a.screen_id, s.key, a.version, s.official_version, a.replaced_version, a.retired
         FROM screen_approvals a JOIN screens s ON s.id = a.screen_id
         WHERE a.proposal_id = $1 AND ($2::text IS NULL OR s.key = $2)
         FOR UPDATE OF s`,
        [proposal.id, input.screen ?? null],
      )
    ).rows.map((raw) => ApprovalRow.parse(raw));
    if (approvals.length === 0) throw new DriveFailure("invalid", 400);
    for (const row of approvals) {
      if (row.official_version === row.version) {
        await tx.query(
          `UPDATE screens SET official_version = $2, born_in = CASE WHEN $2::integer IS NULL THEN $3 ELSE born_in END,
             updated_at = now()
           WHERE id = $1`,
          [row.screen_id, row.replaced_version, proposal.id],
        );
      }
      if (row.retired !== null) {
        await tx.query(
          `UPDATE screens SET archived_at = NULL, archived_by = NULL, archived_reason = NULL, replaced_by = NULL,
             updated_at = now()
           WHERE file_id = $1 AND key = $2 AND replaced_by = $3`,
          [fileId, row.retired, row.key],
        );
      }
      await tx.query("DELETE FROM screen_approvals WHERE proposal_id = $1 AND screen_id = $2", [
        proposal.id,
        row.screen_id,
      ]);
    }
    await applyStatus(tx, caller, item, "in-review", true);
    await touchFile(tx, fileId);
    await touchFile(tx, proposal.id);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "proposal.reopened",
      itemId: proposal.id,
      details: {
        proposal: proposal.key,
        screens: approvals.length,
        ...(input.screen ? { screen: input.screen } : {}),
        ...(input.reason ? { reason: input.reason } : {}),
      },
    });
  });
  return getScreensFile(sql, caller, proposalId);
}

export async function restoreProposal(sql: Sql, caller: DriveCaller, proposalId: string): Promise<ScreensFile> {
  await sql.transaction(async (tx) => {
    const opened = await openFile(tx, caller, proposalId, "write");
    if (opened.proposal === null) throw new DriveFailure("invalid", 400);
    if (opened.proposal.status !== "closed") throw new DriveFailure("invalid", 400);
    await applyStatus(tx, caller, opened.item, "in-review", true);
    await touchFile(tx, opened.fileId);
    await touchFile(tx, opened.proposal.id);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "proposal.restored",
      itemId: opened.proposal.id,
      details: { proposal: opened.proposal.key },
    });
  });
  return getScreensFile(sql, caller, proposalId);
}

export async function archiveProposal(
  sql: Sql,
  caller: DriveCaller,
  proposalId: string,
  reason: string | undefined,
): Promise<ScreensFile> {
  await sql.transaction(async (tx) => {
    const { fileId, proposal, item } = await openProposal(tx, caller, proposalId);
    await applyStatus(tx, caller, item, "closed", false);
    await touchFile(tx, fileId);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "proposal.archived",
      itemId: proposal.id,
      details: { proposal: proposal.key, ...(reason ? { reason } : {}) },
    });
  });
  return getScreensFile(sql, caller, proposalId);
}
